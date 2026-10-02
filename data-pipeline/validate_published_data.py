#!/usr/bin/env python3
"""Validate reviewed facts, graph projections, metrics, and output hash manifest."""
import argparse
import hashlib
import json
import re
from pathlib import Path
import pandas as pd
import numpy as np
from datetime import date
from validate_director_data import validate as validate_directors
from publish_corporate import EDGE_COLUMNS, RELATION_COLUMNS, OWNERSHIP_COLUMNS, SOURCE_COLUMNS, IDENTITY_COLUMNS, validation_errors, DEFAULT_INPUT, ROOT, typed


def validate(output_dir: Path) -> None:
    validate_directors(output_dir, require_complete=True)
    problems = []
    required = {"corporate_relationships": RELATION_COLUMNS, "ownership_summaries": OWNERSHIP_COLUMNS, "sources": SOURCE_COLUMNS, "edges": EDGE_COLUMNS, "node_communities": ["node_id", "community_id"], "identity_evidence": IDENTITY_COLUMNS}
    frames = {}
    for name, columns in required.items():
        path = output_dir / f"{name}.parquet"
        if not path.exists(): problems.append(f"missing {path.name}"); continue
        frame = pd.read_parquet(path)
        if list(frame.columns) != columns: problems.append(f"incorrect {path.name} schema")
        frames[name] = frame
    if len(frames) == len(required):
        edges, sources, relations, ownership = frames["edges"], frames["sources"], frames["corporate_relationships"], frames["ownership_summaries"]
        if not edges.weight.eq(1.0).all(): problems.append("graph edges must have unit structural weights")
        if (~edges.edge_type.isin({"board_member", "subsidiary", "same_auditor", "promoter_holding"})).any(): problems.append("unsupported graph edge type")
        if (edges.source_id == edges.target_id).any(): problems.append("graph self edges are not allowed")
        if sources.source_id.duplicated().any(): problems.append("duplicate source IDs")
        source_ids = set(sources.source_id)
        for metadata in edges.metadata_json.map(json.loads):
            if metadata.get("source_id") not in source_ids: problems.append("graph edge has no resolvable evidence source")
        for frame in [relations, ownership]:
            if not set(frame.source_id).issubset(source_ids): problems.append("fact has missing evidence source")
        corporate = edges[edges.edge_type != "board_member"]
        if set(corporate.edge_id) != {f"corp_{key}" for key in relations.relationship_key}: problems.append("corporate facts and edges disagree")
        nodes = pd.read_parquet(output_dir / "nodes.parquet")
        bundle = json.loads(DEFAULT_INPUT.read_text())
        problems.extend(validation_errors(bundle, nodes, sources, relations, ownership))
        if not relations.equals(typed(bundle["relationships"], RELATION_COLUMNS, {"value"})): problems.append("corporate facts differ from reviewed inputs")
        if not ownership.equals(typed(bundle["ownership_summaries"], OWNERSHIP_COLUMNS, {"holding_pct"})): problems.append("ownership summaries differ from reviewed inputs")
        for source in sources.to_dict("records"):
            archive_path = source.get("archive_path")
            if pd.notna(archive_path) and archive_path:
                path = ROOT / archive_path
                if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != source.get("archive_sha256"): problems.append(f"source capture hash mismatch: {source['source_id']}")
        for node in nodes[nodes.node_type.isin(["company", "bank"])].to_dict("records"):
            metadata = json.loads(node.get("classification_metadata_json") or "{}")
            if node.get("group_name"):
                if metadata.get("group_status") != "verified" or metadata.get("group_source_id") not in source_ids: problems.append("group affiliation requires reviewed evidence source")
                if metadata.get("group_name") != node["group_name"]: problems.append("group affiliation differs from classification metadata")
        fact_rows = relations.set_index("relationship_key").to_dict("index")
        for row in corporate.to_dict("records"):
            metadata = json.loads(row["metadata_json"])
            fact = fact_rows.get(metadata.get("relationship_key"))
            if fact is None: problems.append("corporate edge references missing typed fact"); continue
            if (row["source_id"], row["target_id"], row["edge_type"], row["year"]) != (fact["subject_node_id"], fact["object_node_id"], fact["edge_type"], int(fact["observed_as_of"][:4])): problems.append("corporate endpoint/type/year differs from fact")
            for field in RELATION_COLUMNS:
                if field in {"relationship_key", "subject_node_id", "object_node_id", "edge_type"}: continue
                expected = None if pd.isna(fact[field]) else fact[field]
                if metadata.get(field) != expected: problems.append(f"corporate metadata differs from typed fact: {field}")
        mapping = frames["node_communities"]
        metrics = pd.read_parquet(output_dir / "graph_metrics.parquet")
        if mapping.node_id.duplicated().any() or set(mapping.node_id) != set(nodes.node_id): problems.append("community mapping does not cover graph")
        if set(metrics.node_id) != set(nodes.node_id): problems.append("metrics do not cover graph")
        if metrics.node_id.duplicated().any(): problems.append("duplicate graph metric nodes")
        if not np.isfinite(metrics[["betweenness_centrality", "pagerank", "clustering_coefficient"]].to_numpy()).all(): problems.append("nonfinite graph metrics")
        if not metrics[["node_id", "community_id"]].sort_values("node_id").reset_index(drop=True).equals(mapping.sort_values("node_id").reset_index(drop=True)): problems.append("metrics community mapping mismatch")
        communities = pd.read_parquet(output_dir / "communities.parquet")
        counts = mapping.groupby("community_id").size().to_dict()
        if any(counts.get(row.community_id) != row.member_count for row in communities.itertuples()): problems.append("community member counts disagree")
        appointments = pd.read_parquet(output_dir / "board_appointments.parquet")
        identity = frames["identity_evidence"]
        directors = pd.read_parquet(output_dir / "directors.parquet").set_index("director_key")
        evidence_sources = sources.set_index("source_id").to_dict("index")
        if identity.duplicated(["director_key", "company_key"]).any(): problems.append("duplicate identity evidence per director and company")
        for evidence in identity.to_dict("records"):
            key = evidence["director_key"]
            if key not in directors.index or directors.at[key, "din"] != evidence["verified_din"]: problems.append("identity evidence differs from published DIN"); continue
            if key != "DIN_" + evidence["verified_din"] or evidence["review_status"] != "verified_company_primary_DIN": problems.append("identity evidence must verify company-specific primary DIN")
            if evidence["identity_source_id"] not in source_ids: problems.append("identity evidence references missing source")
            source = evidence_sources.get(evidence["identity_source_id"], {})
            if source.get("company_key") != evidence["company_key"] or not str(source.get("source_type", "")).startswith("issuer_"): problems.append("identity evidence belongs to a different issuer")
            if pd.isna(source.get("verified_at")) or not source.get("verified_at"): problems.append("identity evidence source has no review timestamp")
            if pd.notna(source.get("publication_date")) and source["publication_date"] > evidence["cutoff_date"]: problems.append("identity evidence was published after pinned cutoff")
            normalized = lambda name: re.sub(r"[^a-z0-9]", "", str(name).casefold())
            aliases = [directors.at[key, "canonical_name"]] + json.loads(directors.at[key, "aliases_json"])
            if normalized(evidence["canonical_name"]) not in {normalized(name) for name in aliases}: problems.append("identity evidence name differs from published director and aliases")
            matching = appointments[appointments.director_key.eq(key) & appointments.company_key.eq(evidence["company_key"])]
            if matching.empty or evidence["membership_source_id"] not in set(matching.source_id): problems.append("identity evidence does not preserve membership source")
            if evidence["cutoff_date"] != "2026-08-09" or not evidence["membership_status_preserved"]: problems.append("identity reconciliation changed pinned membership status")
        board = edges[edges.edge_type == "board_member"]
        if set(board.metadata_json.map(lambda raw: json.loads(raw)["appointment_key"])) != set(appointments.appointment_key): problems.append("board graph and appointments disagree")
        banks = pd.read_parquet(output_dir / "bank_aggregates.parquet")
        if not set(banks.source_id).issubset(source_ids): problems.append("bank aggregate has missing evidence source")
        if not {"SBIN.NS", "HDFCBANK.NS", "ICICIBANK.NS", "AXISBANK.NS", "KOTAKBANK.NS", "CANBK.NS", "PNB.NS", "BANKBARODA.NS", "UNIONBANK.NS"}.issubset(set(banks.node_id)): problems.append("bank aggregates do not cover all9 pinned target banks")
        if banks.node_id.duplicated().any() or (~banks.gross_npa_pct.between(0, 100)).any() or (~banks.net_npa_pct.between(0, 100)).any(): problems.append("invalid bank aggregate values or duplicate rows")
        if not np.isfinite(banks[["advances_cr", "gross_npa_pct", "net_npa_pct"]].to_numpy()).all() or (~banks.advances_cr.gt(0)).any(): problems.append("bank aggregates contain invalid or nonfinite advances")
        if banks.advances_basis.isna().any() or banks.advances_basis.eq("").any(): problems.append("bank advances require an accounting basis")
        for value in banks.period_end_date:
            try: date.fromisoformat(value)
            except (ValueError, TypeError): problems.append("invalid bank observation date")
        financial = output_dir / "financial_observations.parquet"
        if not financial.exists(): problems.append("missing financial observations")
        else:
            observations = pd.read_parquet(financial)
            if observations.observation_id.duplicated().any(): problems.append("duplicate financial observations")
            if not set(observations.node_id).issubset(set(nodes.node_id)): problems.append("financial observation references missing node")
            if not np.isfinite(observations.value.dropna()).all(): problems.append("nonfinite financial values")
            from generate_real_fundamentals import METRICS, OBSERVATION_COLUMNS
            if list(observations.columns) != OBSERVATION_COLUMNS: problems.append("financial observations schema mismatch")
            universe = pd.read_parquet(output_dir / "company_universe.parquet")
            target = set(universe[universe.in_nifty100].node_id)
            expected = {(node_id, metric) for node_id in target for metric in METRICS}
            actual = set(zip(observations.node_id, observations.metric))
            if actual != expected or len(observations) != 600: problems.append("financial observations do not cover exactly all6 metrics for all100 targets")
            missing = observations[observations.value.isna()]
            if missing.missing_reason.isna().any() or missing.missing_reason.eq("").any(): problems.append("missing financial values require reasons")
            populated = observations[observations.value.notna()]
            if populated.source_url.isna().any() or populated.retrieved_at.isna().any(): problems.append("populated financial values require retrieval dates and source URLs")
            if populated.value_status.isin({"source_unavailable", "not_attempted", "not_disclosed"}).any(): problems.append("missing financial status carries a numeric value")
            bounded = observations[observations.metric.eq("insider_holding_pct") & observations.value.notna()]
            if (~bounded.value.between(0, 100)).any(): problems.append("insider aggregate must be a valid percentage")
            cap_rows = observations[observations.metric.eq("market_cap_cr")].set_index("node_id")
            cap_nodes = nodes[nodes.node_id.isin(target)].set_index("node_id")
            for node_id in target:
                expected_cap, actual_cap = cap_rows.at[node_id, "value"], cap_nodes.at[node_id, "market_cap_cr"]
                if not (pd.isna(expected_cap) and pd.isna(actual_cap)) and expected_cap != actual_cap: problems.append("node market capitalization differs from typed observation")
            fundamental = pd.read_parquet(output_dir / "fundamentals.parquet")
            if set(fundamental.node_id) != target or fundamental.node_id.duplicated().any(): problems.append("fundamentals do not cover exactly100 pinned companies")
    manifest_path = output_dir / "data_manifest.json"
    if not manifest_path.exists(): problems.append("missing data manifest")
    else:
        manifest = json.loads(manifest_path.read_text())
        if manifest.get("universe_snapshot_date") != "2026-08-09" or manifest.get("board_snapshot_date") != "2026-08-09": problems.append("pinned baseline changed")
        for name, data in manifest.get("artifacts", {}).items():
            path = output_dir / name
            if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != data["sha256"]: problems.append(f"manifest hash mismatch: {name}")
        actual_files = {path.name for path in output_dir.iterdir() if path.is_file() and path.name != "data_manifest.json"}
        if actual_files != set(manifest.get("artifacts", {})): problems.append("manifest does not enumerate exactly all published artifacts")
        for name, expected in manifest.get("input_hashes", {}).items():
            path = ROOT / name
            if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected: problems.append(f"reviewed input hash changed: {name}")
    if problems: raise ValueError("Published data validation failed:\n- " + "\n- ".join(sorted(set(problems))))
    print("All published data validation passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parent.parent / "public/data")
    validate(parser.parse_args().output_dir)
