"""Publish individually reviewed corporate facts; legacy claims are audit-only."""
from __future__ import annotations
import hashlib
import json
from datetime import date
from pathlib import Path
import pandas as pd
from publish_directors import SCHEMAS, _frame, _text

ROOT = Path(__file__).resolve().parent
DEFAULT_INPUT = ROOT / "research/corporate_reviewed.json"
EDGE_COLUMNS = ["edge_id", "source_id", "target_id", "edge_type", "weight", "year", "metadata_json"]
RELATION_COLUMNS = ["relationship_key", "subject_node_id", "object_node_id", "edge_type", "relationship_subtype", "value", "unit", "observed_as_of", "valid_from", "valid_to", "source_id", "evidence_locator", "verification_status"]
OWNERSHIP_COLUMNS = ["ownership_summary_key", "company_node_id", "category", "holding_pct", "observed_as_of", "source_id", "evidence_locator", "verification_status"]
IDENTITY_COLUMNS = ["director_key", "original_director_key", "company_key", "canonical_name", "verified_din", "identity_source_id", "evidence_locator", "review_status", "reviewed_at", "membership_source_id", "cutoff_date", "membership_status_preserved"]
SOURCE_COLUMNS = SCHEMAS["director_sources"] + ["publication_date", "observed_as_of", "archive_status", "archive_path", "archive_kind", "archive_sha256"]
ACCEPTED = {"verified_primary", "verified_primary_fallback"}


def typed(rows: list[dict], columns: list[str], numeric: set[str] = frozenset()) -> pd.DataFrame:
    frame = pd.DataFrame([{key: row.get(key) for key in columns} for row in rows], columns=columns)
    for key in columns:
        frame[key] = pd.to_numeric(frame[key], errors="raise").astype("float64") if key in numeric else frame[key].astype("string")
    return frame.sort_values(columns[0], kind="stable").reset_index(drop=True)


def source_union(board_sources: pd.DataFrame, corporate_sources: list[dict]) -> pd.DataFrame:
    rows = []
    for item in board_sources.to_dict("records") + corporate_sources:
        row = {key: item.get(key) for key in SOURCE_COLUMNS}
        row["observed_as_of"] = _text(row["observed_as_of"]) or _text(row["period_end_date"]) or None
        row["archive_status"] = _text(row["archive_status"]) or "legacy_unarchived"
        rows.append(row)
    frame = pd.DataFrame(rows, columns=SOURCE_COLUMNS)
    for key in SOURCE_COLUMNS:
        frame[key] = frame[key].fillna(False).astype(bool) if key == "is_fallback" else frame[key].astype("string")
    if frame.source_id.duplicated().any():
        raise ValueError("Duplicate source IDs in unified source catalog")
    return frame.sort_values("source_id", kind="stable").reset_index(drop=True)


def validation_errors(bundle: dict, nodes: pd.DataFrame, sources: pd.DataFrame, relations: pd.DataFrame, ownership: pd.DataFrame) -> list[str]:
    errors = []
    cutoff = bundle["snapshot_date"]
    node_ids, source_ids = set(nodes.node_id), set(sources.source_id)
    source_rows = sources.set_index("source_id").to_dict("index")
    for label, frame in (("relationships", relations), ("ownership summaries", ownership)):
        if frame[frame.columns[0]].isna().any() or frame[frame.columns[0]].duplicated().any(): errors.append(f"{label} has blank or duplicate keys")
        if not set(frame.source_id).issubset(source_ids): errors.append(f"{label} references missing sources")
        if (~frame.verification_status.isin(ACCEPTED)).any(): errors.append(f"{label} contains unverified facts")
        if (~frame.observed_as_of.str.match(r"^\d{4}-\d{2}-\d{2}$", na=False)).any(): errors.append(f"{label} requires ISO observation dates")
        if (frame.observed_as_of > cutoff).any(): errors.append(f"{label} observation exceeds pinned cutoff")
        if frame.evidence_locator.isna().any() or frame.evidence_locator.eq("").any(): errors.append(f"{label} has missing evidence locators")
        for row in frame.to_dict("records"):
            source = source_rows.get(row["source_id"], {})
            try:
                date.fromisoformat(row["observed_as_of"])
            except (ValueError, TypeError):
                errors.append(f"{label} contains invalid calendar observation dates")
            if not _text(source.get("canonical_url")).startswith("https://"): errors.append(f"{label} has non-HTTPS evidence")
            if not _text(source.get("verified_at")): errors.append(f"{label} source has no verification timestamp")
            if source.get("source_type") != "issuer_primary_disclosure": errors.append(f"{label} requires reviewed primary issuer evidence")
            if _text(source.get("period_end_date")) and row["observed_as_of"] != source["period_end_date"]: errors.append(f"{label} observation differs from source period")
            if _text(source.get("publication_date")) > cutoff: errors.append(f"{label} evidence was published after pinned cutoff")
    if not set(relations.subject_node_id).union(relations.object_node_id).issubset(node_ids): errors.append("relationships reference missing endpoints")
    if (relations.subject_node_id == relations.object_node_id).any(): errors.append("relationships contain self edges")
    if (~relations.edge_type.isin({"subsidiary", "same_auditor", "promoter_holding"})).any(): errors.append("unsupported corporate relationship type")
    if (~relations.unit.isin({"relationship", "percent"})).any(): errors.append("unsupported corporate value unit")
    for row in relations.to_dict("records"):
        for field in ("valid_from", "valid_to"):
            if _text(row.get(field)):
                try: date.fromisoformat(row[field])
                except (ValueError, TypeError): errors.append(f"relationships contain invalid {field}")
        if _text(row.get("valid_from")) and row["valid_from"] > row["observed_as_of"]: errors.append("relationship observed before validity begins")
        if _text(row.get("valid_to")) and row["valid_to"] < row["observed_as_of"]: errors.append("relationship observed after validity ends")
    auditor = relations[relations.edge_type.eq("same_auditor")]
    if (~auditor.relationship_subtype.isin({"statutory_auditor", "joint_statutory_auditor"})).any(): errors.append("auditor fact must distinguish statutory scope")
    if (~auditor.unit.eq("relationship")).any() or auditor.value.notna().any(): errors.append("auditor appointment has no numeric financial value")
    if (~ownership.category.eq("promoter_and_promoter_group")).any(): errors.append("unsupported ownership category")
    percent = relations[relations.unit.eq("percent")]
    if percent.value.isna().any() or (~percent.value.between(0, 100)).any(): errors.append("ownership percentages must be between 0 and 100")
    if not set(ownership.company_node_id).issubset(node_ids): errors.append("ownership summaries reference missing companies")
    if ownership.holding_pct.isna().any() or (~ownership.holding_pct.between(0, 100)).any(): errors.append("ownership summaries require valid percentages")
    claims = bundle.get("claim_reviews", [])
    if len(claims) != 82 or len({row["claim_key"] for row in claims}) != 82: errors.append("expected individual outcomes for all 82 underlying legacy claims")
    allowed_outcomes = {"replaced_verified", "verified_observation", "contradicted_primary", "aggregate_reclassified", "primary_source_unavailable", "insufficient_primary_evidence"}
    for claim in claims:
        if claim.get("outcome") not in allowed_outcomes or not claim.get("review_note") or not claim.get("reviewed_source_urls"): errors.append(f"incomplete claim research outcome: {claim.get('claim_key')}")
    originals = bundle.get("legacy_quarantine", [])
    if len(originals) != 146 or len({row["edge_id"] for row in originals}) != 146: errors.append("expected preserved 146 original corporate records")
    legacy = json.loads((ROOT / "research/legacy_corporate_claims.json").read_text())["original_records"]
    preserved = {row["edge_id"]: row for row in originals}
    expected_claims = {row["edge_type"] + ":" + row["source_id"] + ":" + row["target_id"] for row in legacy}
    if {row["claim_key"] for row in claims} != expected_claims: errors.append("claim reviews do not match preserved underlying claims")
    for row in legacy:
        if any(preserved.get(row["edge_id"], {}).get(key) != value for key, value in row.items()): errors.append(f"original corporate record changed: {row['edge_id']}")
    for source in bundle.get("sources", []):
        path = source.get("archive_path")
        if path:
            archive = ROOT / path
            if not archive.is_file() or hashlib.sha256(archive.read_bytes()).hexdigest() != source.get("archive_sha256"): errors.append(f"source archive hash mismatch: {source['source_id']}")
    return errors


def publish(output_dir: Path, input_path: Path = DEFAULT_INPUT, financial_input: Path | None = None) -> dict:
    bundle = json.loads(input_path.read_text())
    nodes = pd.read_parquet(output_dir / "nodes.parquet")
    # Family/network seed connectors are not evidence-backed identities.
    nodes = nodes[~nodes.node_type.isin(["promoter_group", "audit_firm"])].copy()
    entities = []
    for item in bundle.get("entities", []):
        row = {key: None for key in nodes.columns}
        row.update({"node_id": item["node_id"], "node_type": item["node_type"], "name": item["name"], "sector": "Professional Services" if item["node_type"] == "audit_firm" else "", "market_cap_cr": 0.0, "exchange": "", "listing_status": "connector", "group_name": "", "description": item.get("description", "Reviewed legal entity"), "in_nifty100": False})
        entities.append(row)
    if entities: nodes = pd.concat([nodes, pd.DataFrame(entities, columns=nodes.columns)], ignore_index=True)
    nodes = nodes.sort_values("node_id", kind="stable").reset_index(drop=True)
    relations = typed(bundle.get("relationships", []), RELATION_COLUMNS, {"value"})
    ownership = typed(bundle.get("ownership_summaries", []), OWNERSHIP_COLUMNS, {"holding_pct"})
    bank_input = ROOT / "research/bank_inputs.json"
    bank_sources = []
    if bank_input.exists():
        for bank in json.loads(bank_input.read_text())["banks"]:
            bank_sources.append({"source_id": bank["source_id"], "company_key": bank["node_id"], "canonical_url": bank["source_url"], "source_type": "issuer_bank_results", "reporting_period": "FY2025", "period_end_date": bank["period_end_date"], "retrieved_at": bank.get("reviewed_at"), "verified_at": bank.get("reviewed_at"), "document_sha256": bank.get("source_content_sha256"), "evidence_locator": bank["evidence_locator"], "review_status": bank["review_status"], "is_fallback": True, "staleness_reason": "Dated bank aggregate observation", "archive_status": bank["archive_status"]})
    group_input = ROOT / "research/group_affiliations.json"
    group_bundle = json.loads(group_input.read_text()) if group_input.exists() else {"sources": [], "affiliations": []}
    for affiliation in group_bundle.get("affiliations", []):
        selected = nodes.node_id.eq(affiliation["node_id"])
        for index in nodes.index[selected]:
            metadata = json.loads(_text(nodes.at[index, "classification_metadata_json"]) or "{}")
            metadata.update({key: value for key, value in affiliation.items() if key.startswith("group_")})
            nodes.at[index, "classification_metadata_json"] = json.dumps(metadata, sort_keys=True, ensure_ascii=False)
            if affiliation["group_status"] == "verified": nodes.at[index, "group_name"] = affiliation["group_name"]
    financial_cache = financial_input or ROOT / "research/financial_inputs.json"
    financial_sources = json.loads(financial_cache.read_text()).get("sources", []) if financial_cache.exists() else []
    financial_path = output_dir / "financial_observations.parquet"
    if financial_path.exists():
        observations = pd.read_parquet(financial_path)
        catalog_urls = {row["canonical_url"] for row in financial_sources}
        for (node_id, url), group in observations.dropna(subset=["source_url"]).groupby(["node_id", "source_url"], sort=True):
            if url in catalog_urls: continue
            status = "provider_response_received" if group.value.notna().any() else "acquisition_failed_or_not_disclosed"
            financial_sources.append({"source_id": "FINSRC_" + hashlib.sha256(f"{node_id}\x1f{url}".encode()).hexdigest()[:20], "company_key": node_id, "canonical_url": url, "source_type": "yahoo_finance", "reporting_period": "Provider retrieval; metric periods are recorded separately", "retrieved_at": _text(group.retrieved_at.dropna().min()) or None, "verified_at": None, "evidence_locator": "Provider response fields; see financial_observations value_status and metric period", "review_status": status, "is_fallback": False, "staleness_reason": "Provider values are not primary issuer-verified observations", "archive_status": "provider_response_not_retained"})
    identity_input = ROOT / "research/identity_resolutions.json"
    identity_bundle = json.loads(identity_input.read_text()) if identity_input.exists() else {"sources": [], "resolutions": []}
    for source in identity_bundle.get("sources", []):
        if source.get("archive_path") and not source.get("archive_kind"): source["archive_kind"] = "reviewed_identity_extract"
    sources = source_union(pd.read_parquet(output_dir / "director_sources.parquet"), bundle.get("sources", []) + bank_sources + financial_sources + group_bundle.get("sources", []) + identity_bundle.get("sources", []))
    errors = validation_errors(bundle, nodes, sources, relations, ownership)
    if errors: raise ValueError("Corporate data validation failed:\n- " + "\n- ".join(errors))
    edges = []
    for row in relations.to_dict("records"):
        metadata = {key: None if pd.isna(value) else value for key, value in row.items() if key not in {"subject_node_id", "object_node_id", "edge_type"}}
        edges.append({"edge_id": f"corp_{row['relationship_key']}", "source_id": row["subject_node_id"], "target_id": row["object_node_id"], "edge_type": row["edge_type"], "weight": 1.0, "year": int(row["observed_as_of"][:4]), "metadata_json": json.dumps(metadata, sort_keys=True)})
    nodes.to_parquet(output_dir / "nodes.parquet", index=False)
    pd.DataFrame(edges, columns=EDGE_COLUMNS).to_parquet(output_dir / "edges.parquet", index=False)
    relations.to_parquet(output_dir / "corporate_relationships.parquet", index=False)
    ownership.to_parquet(output_dir / "ownership_summaries.parquet", index=False)
    sources.to_parquet(output_dir / "sources.parquet", index=False)
    identity = typed(identity_bundle.get("resolutions", []), IDENTITY_COLUMNS)
    identity["membership_status_preserved"] = identity.membership_status_preserved.eq("True")
    identity = identity.sort_values(["director_key", "company_key"], kind="stable").reset_index(drop=True)
    identity.to_parquet(output_dir / "identity_evidence.parquet", index=False)
    quarantine = pd.DataFrame(bundle["legacy_quarantine"]).sort_values("edge_id", kind="stable")
    quarantine.to_parquet(output_dir / "quarantined_relationships.parquet", index=False)
    report = {"snapshot_date": bundle["snapshot_date"], "original_record_count": len(quarantine), "underlying_claim_count": len(bundle["claim_reviews"]), "accepted_relationship_count": len(relations), "ownership_summary_count": len(ownership), "research_outcome_counts": pd.Series([row["outcome"] for row in bundle["claim_reviews"]]).value_counts().sort_index().to_dict(), "claim_reviews": bundle["claim_reviews"]}
    (output_dir / "corporate_review_report.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    return report
