#!/usr/bin/env python3
"""Publish reviewed director research as typed, deterministic Parquet datasets.

The canonical input is ``research/directors_reviewed.json``.  Source documents are
not downloaded by this program: researchers check facts and provenance into the
JSON bundle, then this module validates and publishes them.  The old
``board_disclosures.json`` file is supported as an explicitly incomplete legacy
input so existing verified records are not lost while the reviewed snapshot is
being assembled.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
from datetime import datetime
from pathlib import Path
from typing import Any, Iterable

import networkx as nx
import pandas as pd


ROOT = Path(__file__).resolve().parent
DEFAULT_INPUT = ROOT / "research" / "directors_reviewed.json"
LEGACY_INPUT = ROOT / "research" / "board_disclosures.json"
DEFAULT_OUTPUT = ROOT.parent / "public" / "data"
SNAPSHOT_DATE = "2026-08-09"
# Exchange filings use several non-MCA placeholders for directors who do not
# have a disclosed DIN.  They are company-scoped identities, never global DINs.
MISSING_DINS = {"", "00000000", "00000001", "99999999"}

SCHEMAS: dict[str, list[str]] = {
    "company_universe": [
        "company_key", "cin", "nse_symbol", "bse_code", "isin", "legal_name",
        "display_name", "aliases_json", "node_id", "in_nifty100", "is_external",
        "snapshot_date", "coverage_status", "coverage_note", "source_id",
    ],
    "directors": [
        "director_key", "din", "canonical_name", "aliases_json", "identity_status",
        "is_provisional", "snapshot_date",
    ],
    "board_appointments": [
        "appointment_key", "company_key", "director_key", "raw_designation",
        "is_executive", "is_independent", "is_promoter", "is_chairperson",
        "appointment_status", "appointment_date", "appointment_date_reason",
        "reappointment_date", "reappointment_date_reason", "cessation_date",
        "cessation_date_reason", "snapshot_date", "source_id", "evidence_locator",
        "verification_status", "role_classification_json",
    ],
    "board_committees": [
        "committee_membership_key", "company_key", "director_key", "committee_name",
        "committee_role", "appointment_date", "appointment_date_reason",
        "cessation_date", "cessation_date_reason", "snapshot_date", "source_id",
        "evidence_locator", "verification_status",
    ],
    "director_sources": [
        "source_id", "company_key", "canonical_url", "source_type", "reporting_period",
        "period_end_date", "retrieved_at", "verified_at", "document_sha256",
        "evidence_locator", "review_status", "is_fallback", "staleness_reason",
    ],
}


def _text(value: Any) -> str:
    if value is None or value is pd.NA:
        return ""
    try:
        if pd.isna(value):
            return ""
    except (TypeError, ValueError):
        pass
    return str(value).strip()


def _bool(value: Any) -> bool:
    if isinstance(value, bool):
        return value
    return _text(value).lower() in {"1", "true", "yes", "y"}


def _slug(value: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "_", value.upper()).strip("_")


def _stable_key(prefix: str, *parts: Any) -> str:
    value = "\x1f".join(_text(part) for part in parts)
    return f"{prefix}_{hashlib.sha256(value.encode('utf-8')).hexdigest()[:20]}"


def _json_list(value: Any) -> str:
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            value = parsed if isinstance(parsed, list) else [value]
        except json.JSONDecodeError:
            value = [value]
    return json.dumps(sorted({_text(item) for item in (value or []) if _text(item)}), ensure_ascii=False)


def _din(value: Any) -> str:
    text = _text(value)
    if not text:
        return ""
    if not text.isdigit() or len(text) > 8:
        raise ValueError(f"Invalid DIN {text!r}; expected at most eight digits")
    return text.zfill(8)


def _date(value: Any) -> str:
    text = _text(value)
    if not text:
        return ""
    for pattern in ("%Y-%m-%d", "%d-%b-%Y"):
        try:
            return datetime.strptime(text, pattern).date().isoformat()
        except ValueError:
            pass
    raise ValueError(f"Invalid date {text!r}; expected YYYY-MM-DD or DD-Mon-YYYY")


def normalize_role(raw: str) -> dict[str, bool]:
    role = re.sub(r"[‐‑‒–—]", "-", _text(raw).lower())
    non_executive = bool(re.search(r"\bnon[ -]?executive\b|\bnined\b", role))
    non_independent = bool(re.search(r"\bnon[ -]?independent\b|\bnined\b", role))
    return {
        "is_executive": bool(re.search(r"\bexecutive\b|\bmd\b|managing director|whole[ -]?time", role)) and not non_executive,
        "is_independent": ("independent" in role or bool(re.search(r"\bid\b", role))) and not non_independent,
        "is_promoter": "promoter" in role and not bool(re.search(r"non[ -]?promoter|related to promoter", role)),
        "is_chairperson": bool(re.search(r"chair(man|person|woman)?|\(c\)", role)),
    }


def role_classification(raw: str) -> dict[str, str]:
    """Keep unspecified titles distinguishable from an explicit negative category."""
    role = re.sub(r"[‐‑‒–—]", "-", _text(raw).lower())
    flags = normalize_role(raw)
    negatives = {
        "is_independent": bool(re.search(r"\bnon[ -]?independent\b|\bnined\b", role)),
        "is_executive": bool(re.search(r"\bnon[ -]?executive\b|\bnined\b", role)),
        "is_promoter": bool(re.search(r"\bnon[ -]?promoter\b", role)),
        "is_chairperson": False,
    }
    return {key: "confirmed_positive" if value else "confirmed_negative" if negatives[key] else "not_disclosed" for key, value in flags.items()}


def _records(raw: dict[str, Any], key: str) -> list[dict[str, Any]]:
    value = raw.get(key, [])
    if not isinstance(value, list):
        raise ValueError(f"{key} must be a JSON array")
    return value


def load_reviewed(path: Path) -> dict[str, Any]:
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Reviewed research root must be a JSON object")
        return data
    if path != DEFAULT_INPUT or not LEGACY_INPUT.exists():
        raise FileNotFoundError(path)
    return adapt_legacy(json.loads(LEGACY_INPUT.read_text(encoding="utf-8")))


def adapt_legacy(data: dict[str, Any]) -> dict[str, Any]:
    """Convert the prior five-company input without upgrading its evidence claims."""
    companies, directors, appointments, sources = [], {}, [], []
    for node_id, info in sorted(data.items()):
        company_key = node_id
        source_id = _stable_key("SRC", node_id, info.get("source_url"), info.get("as_of"))
        companies.append({
            "company_key": company_key, "nse_symbol": node_id.removesuffix(".NS"),
            "node_id": node_id, "legal_name": node_id, "display_name": node_id,
            "in_nifty100": True, "coverage_status": "legacy_partial",
            "coverage_note": "Legacy disclosure; not the pinned NIFTY 100 snapshot", "source_id": source_id,
        })
        sources.append({
            "source_id": source_id, "company_key": company_key,
            "canonical_url": info.get("source_url", ""), "source_type": "annual_report",
            "reporting_period": info.get("as_of", ""), "review_status": "legacy_verified",
            "is_fallback": True, "staleness_reason": "Predates the 2026-06-30 preferred quarter",
        })
        for item in info.get("directors", []):
            din = _din(item.get("din"))
            director_key = f"DIN_{din}" if din not in MISSING_DINS else _stable_key("PROV", company_key, item.get("name"))
            directors.setdefault(director_key, {
                "director_key": director_key, "din": din, "canonical_name": item.get("name", ""),
                "identity_status": "verified_din" if din not in MISSING_DINS else "provisional",
            })
            appointments.append({
                "company_key": company_key, "director_key": director_key,
                "raw_designation": item.get("category", ""), "appointment_status": "current",
                "source_id": source_id, "evidence_locator": "Board composition table",
                "verification_status": "legacy_verified",
            })
    return {
        "snapshot_date": SNAPSHOT_DATE, "company_universe": companies,
        "directors": list(directors.values()), "board_appointments": appointments,
        "board_committees": [], "director_sources": sources,
        "unresolved_candidates": [],
    }


def _frame(rows: Iterable[dict[str, Any]], schema: str) -> pd.DataFrame:
    cols = SCHEMAS[schema]
    cleaned = [{column: row.get(column, "") for column in cols} for row in rows]
    frame = pd.DataFrame(cleaned, columns=cols)
    string_columns = [c for c in cols if c not in {"in_nifty100", "is_external", "is_provisional", "is_executive", "is_independent", "is_promoter", "is_chairperson", "is_fallback"}]
    bool_columns = [c for c in cols if c not in string_columns]
    nullable = {
        "cin", "bse_code", "isin", "coverage_note", "source_id", "din",
        "appointment_date", "reappointment_date", "cessation_date", "evidence_locator",
        "period_end_date", "retrieved_at", "verified_at", "document_sha256",
        "staleness_reason",
    }
    for column in string_columns:
        frame[column] = frame[column].map(_text)
        if column in nullable:
            frame[column] = frame[column].replace("", pd.NA)
        frame[column] = frame[column].astype("string")
    for column in bool_columns:
        frame[column] = frame[column].map(_bool).astype(bool)
    return frame


def canonicalize(bundle: dict[str, Any]) -> dict[str, pd.DataFrame]:
    snapshot_date = _text(bundle.get("snapshot_date")) or SNAPSHOT_DATE

    companies = []
    for item in _records(bundle, "company_universe"):
        nse = _text(item.get("nse_symbol")).removesuffix(".NS")
        external = _bool(item.get("is_external"))
        company_key = _text(item.get("company_key") or item.get("cin") or nse or item.get("legal_name"))
        companies.append({
            **item, "company_key": company_key, "nse_symbol": nse,
            "node_id": _text(item.get("node_id")) or (f"{nse}.NS" if nse else f"EXT_{_slug(company_key)}"),
            "aliases_json": _json_list(item.get("aliases", item.get("aliases_json", []))),
            "in_nifty100": _bool(item.get("in_nifty100")) and not external,
            "is_external": external, "snapshot_date": snapshot_date,
        })

    directors = []
    director_alias: dict[str, str] = {}
    for item in _records(bundle, "directors"):
        din = _din(item.get("din"))
        provisional = din in MISSING_DINS
        supplied = _text(item.get("director_key"))
        company_scope = _text(item.get("company_key") or item.get("provisional_company_key"))
        if provisional and not company_scope:
            raise ValueError(f"Provisional director {_text(item.get('canonical_name') or item.get('name'))!r} needs company_key")
        key = _stable_key("PROV", company_scope, item.get("canonical_name") or item.get("name")) if provisional else (supplied or f"DIN_{din}")
        director_alias[_text(item.get("director_key")) or key] = key
        directors.append({
            **item, "director_key": key, "din": "" if provisional else din,
            "canonical_name": _text(item.get("canonical_name") or item.get("name")),
            "aliases_json": _json_list(item.get("aliases", item.get("aliases_json", []))),
            "identity_status": "company_scoped_provisional_no_din" if provisional else (_text(item.get("identity_status")) or "verified_din"),
            "is_provisional": provisional, "snapshot_date": snapshot_date,
        })

    appointments = []
    for item in _records(bundle, "board_appointments"):
        company_key = _text(item.get("company_key"))
        director_key = director_alias.get(_text(item.get("director_key")), _text(item.get("director_key")))
        status = _text(item.get("appointment_status")) or "current"
        role = normalize_role(_text(item.get("raw_designation")))
        classifications = role_classification(_text(item.get("raw_designation")))
        for flag in role:
            # An explicit textual negation must win over stale parser booleans.
            if isinstance(item.get(flag), bool) and classifications[flag] != "confirmed_negative":
                role[flag] = item[flag]
                classifications[flag] = "confirmed_positive" if item[flag] else "confirmed_negative"
        appointment_date = _date(item.get("appointment_date"))
        reappointment_date = _date(item.get("reappointment_date"))
        cessation_date = _date(item.get("cessation_date"))
        appointments.append({
            **item, **role, "company_key": company_key, "director_key": director_key,
            "appointment_key": _text(item.get("appointment_key")) or _stable_key("APPT", company_key, director_key, status, appointment_date, cessation_date),
            "appointment_status": status, "snapshot_date": snapshot_date,
            "role_classification_json": json.dumps(classifications, sort_keys=True),
            "appointment_date": appointment_date, "reappointment_date": reappointment_date, "cessation_date": cessation_date,
            "appointment_date_reason": _text(item.get("appointment_date_reason")) or ("" if appointment_date else "not_disclosed"),
            "reappointment_date_reason": _text(item.get("reappointment_date_reason")) or ("" if reappointment_date else "not_disclosed"),
            "cessation_date_reason": _text(item.get("cessation_date_reason")) or ("" if cessation_date else ("not_applicable_current" if status == "current" else "not_disclosed")),
        })

    committees = []
    for item in _records(bundle, "board_committees"):
        company_key, director_key = _text(item.get("company_key")), director_alias.get(_text(item.get("director_key")), _text(item.get("director_key")))
        appointment_date = _date(item.get("appointment_date"))
        cessation_date = _date(item.get("cessation_date"))
        committees.append({
            **item, "company_key": company_key, "director_key": director_key,
            "committee_membership_key": _text(item.get("committee_membership_key")) or _stable_key("COMM", company_key, director_key, item.get("committee_name"), item.get("committee_role")),
            "snapshot_date": snapshot_date, "appointment_date": appointment_date, "cessation_date": cessation_date,
            "appointment_date_reason": _text(item.get("appointment_date_reason")) or ("" if appointment_date else "not_disclosed"),
            "cessation_date_reason": _text(item.get("cessation_date_reason")) or ("" if cessation_date else "not_applicable_current"),
        })

    sources = [{**item, "is_fallback": _bool(item.get("is_fallback"))} for item in _records(bundle, "director_sources")]
    result = {
        "company_universe": _frame(companies, "company_universe"),
        "directors": _frame(directors, "directors"),
        "board_appointments": _frame(appointments, "board_appointments"),
        "board_committees": _frame(committees, "board_committees"),
        "director_sources": _frame(sources, "director_sources"),
    }
    for key, frame in result.items():
        sort_cols = [c for c in SCHEMAS[key] if c.endswith("_key") or c == "source_id"]
        result[key] = frame.sort_values(sort_cols, kind="stable").reset_index(drop=True) if sort_cols else frame
    return result


def validation_errors(frames: dict[str, pd.DataFrame], require_complete: bool = False) -> list[str]:
    errors: list[str] = []
    companies, directors = frames["company_universe"], frames["directors"]
    appointments, committees, sources = frames["board_appointments"], frames["board_committees"], frames["director_sources"]
    keys = {
        "company_universe": "company_key", "directors": "director_key",
        "board_appointments": "appointment_key", "board_committees": "committee_membership_key",
        "director_sources": "source_id",
    }
    for name, key in keys.items():
        frame = frames[name]
        if frame[key].isna().any() or frame[key].eq("").fillna(False).any(): errors.append(f"{name}.{key} contains blank values")
        if frame[key].duplicated().any(): errors.append(f"{name}.{key} contains duplicates")
    company_keys, director_keys, source_ids = set(companies.company_key), set(directors.director_key), set(sources.source_id)
    missing_company_sources = set(companies.source_id.dropna()) - source_ids
    if missing_company_sources: errors.append(f"company_universe references missing sources: {sorted(missing_company_sources)}")
    source_company_keys = {key for key in sources.company_key.dropna() if key}
    missing_source_companies = source_company_keys - company_keys
    if missing_source_companies: errors.append(f"director_sources reference missing companies: {sorted(missing_source_companies)}")
    for label, frame in (("appointments", appointments), ("committees", committees)):
        missing_companies = set(frame.company_key) - company_keys
        missing_directors = set(frame.director_key) - director_keys
        missing_sources = set(frame.source_id) - source_ids
        if missing_companies: errors.append(f"{label} reference missing companies: {sorted(missing_companies)}")
        if missing_directors: errors.append(f"{label} reference missing directors: {sorted(missing_directors)}")
        if missing_sources: errors.append(f"{label} reference missing sources: {sorted(missing_sources)}")
    bad_urls = sources[~sources.canonical_url.str.match(r"^https://", na=False)]
    if not bad_urls.empty: errors.append("director_sources contains blank or non-HTTPS canonical_url")
    if (directors.is_provisional & directors.din.notna()).any(): errors.append("provisional director contains a DIN")
    if (directors.is_provisional & directors.identity_status.str.contains("verified_din", na=False)).any(): errors.append("provisional director claims verified DIN")
    if ((~directors.is_provisional) & ~directors.din.str.match(r"^\d{8}$", na=False)).any(): errors.append("verified director requires an eight-character DIN")
    if directors.din.dropna().duplicated().any(): errors.append("director DIN is assigned to multiple identities")
    source_company = dict(zip(sources.source_id, sources.company_key))
    for label, frame in (("appointments", appointments), ("committees", committees)):
        mismatches = frame[frame.apply(lambda row: source_company.get(row.source_id) not in {row.company_key, ""}, axis=1)] if not frame.empty else frame
        if not mismatches.empty: errors.append(f"{label} source belongs to another company")
    normalized_roles = appointments.raw_designation.str.replace(r"[‐‑‒–—]", "-", regex=True)
    non_independent = normalized_roles.str.contains(r"non[ -]?independent|\bnined\b", case=False, regex=True, na=False)
    if (non_independent & appointments.is_independent).any(): errors.append("non-independent role is marked independent")
    if (~appointments.appointment_status.isin({"current", "former"})).any(): errors.append("unsupported appointment_status")
    if ((appointments.appointment_status == "current") & appointments.cessation_date.notna()).any(): errors.append("current appointment has a cessation date")
    for field in ("appointment_date", "reappointment_date", "cessation_date"):
        if (appointments[field].fillna("") > appointments.snapshot_date).any(): errors.append(f"{field} is after the pinned snapshot")
    required_appointment_fields = ["company_key", "director_key", "raw_designation", "appointment_status", "source_id", "verification_status"]
    for field in required_appointment_fields:
        if appointments[field].isna().any() or appointments[field].eq("").fillna(False).any():
            errors.append(f"board_appointments.{field} contains blank values")
    for field in ("appointment_date", "reappointment_date", "cessation_date"):
        reason = f"{field}_reason"
        if ((appointments[field].isna() | appointments[field].eq("")) & (appointments[reason].isna() | appointments[reason].eq(""))).fillna(False).any():
            errors.append(f"board_appointments missing both {field} and {reason}")
        if (~appointments[field].isna() & ~appointments[field].str.match(r"^\d{4}-\d{2}-\d{2}$", na=True)).any():
            errors.append(f"board_appointments.{field} contains non-ISO dates")
    for field in ("appointment_date", "cessation_date"):
        reason = f"{field}_reason"
        if ((committees[field].isna() | committees[field].eq("")) & (committees[reason].isna() | committees[reason].eq(""))).fillna(False).any():
            errors.append(f"board_committees missing both {field} and {reason}")
        if (~committees[field].isna() & ~committees[field].str.match(r"^\d{4}-\d{2}-\d{2}$", na=True)).any():
            errors.append(f"board_committees.{field} contains non-ISO dates")
    if require_complete:
        universe = companies[companies.in_nifty100]
        if len(universe) != 100: errors.append(f"expected exactly 100 NIFTY companies, found {len(universe)}")
        allowed = {"reviewed_complete", "reviewed_current", "reviewed_fallback", "research_pending"}
        invalid_coverage = universe[~universe.coverage_status.isin(allowed)]
        if not invalid_coverage.empty: errors.append(f"{len(invalid_coverage)} NIFTY companies have an unsupported research status")
        pending = universe[universe.coverage_status == "research_pending"]
        if (pending.coverage_note.isna() | pending.coverage_note.eq("")).any(): errors.append("research-pending companies require coverage_note")
        complete_keys = set(universe[universe.coverage_status.isin({"reviewed_complete", "reviewed_current", "reviewed_fallback"})].company_key)
        without_roster = complete_keys - set(appointments[appointments.appointment_status == "current"].company_key)
        if without_roster: errors.append(f"NIFTY companies without current board roster: {sorted(without_roster)}")
    return errors


def derive_graph(frames: dict[str, pd.DataFrame], output_dir: Path) -> None:
    nodes_path, edges_path = output_dir / "nodes.parquet", output_dir / "edges.parquet"
    if not nodes_path.exists() or not edges_path.exists():
        return
    nodes, edges = pd.read_parquet(nodes_path), pd.read_parquet(edges_path)
    nodes = nodes[~nodes.node_type.isin(["director", "external_company"])].copy()
    edges = edges[edges.edge_type != "board_member"].copy()
    companies, directors, appointments = frames["company_universe"], frames["directors"], frames["board_appointments"]
    source_records = frames["director_sources"].set_index("source_id").to_dict("index")
    company_nodes = dict(zip(companies.company_key, companies.node_id))
    existing_ids = set(nodes.node_id)
    # The reviewed crosswalk, not the old seed list, defines the complete snapshot.
    # Add missing in-universe and verified external companies to the compatible graph.
    extra_companies = companies[~companies.node_id.isin(existing_ids)]
    if "in_nifty100" not in nodes.columns:
        nodes["in_nifty100"] = nodes.node_id.isin(set(companies[companies.in_nifty100].node_id))
    node_cols = list(nodes.columns)
    added = []
    for _, item in extra_companies.iterrows():
        row = {c: "" for c in node_cols}
        row.update({
            "node_id": item.node_id,
            "node_type": "external_company" if item.is_external else "company",
            "name": item.display_name, "market_cap_cr": None,
            "exchange": "NSE" if item.nse_symbol else "",
            "listing_status": "listed_external" if item.is_external else "listed",
            "description": "Verified external listed company; outside NIFTY 100 snapshot" if item.is_external else "NIFTY 100 constituent from reviewed snapshot crosswalk",
            "in_nifty100": bool(item.in_nifty100),
        })
        added.append(row)
    for _, item in directors.iterrows():
        row = {c: "" for c in node_cols}
        row.update({"node_id": item.director_key, "node_type": "director", "name": item.canonical_name, "market_cap_cr": 0.0, "listing_status": "person", "description": f"Director identity {item.identity_status}", "in_nifty100": False})
        added.append(row)
    if added:
        nodes = pd.concat([nodes, pd.DataFrame(added, columns=node_cols)], ignore_index=True)
    board_rows = []
    for _, item in appointments.iterrows():
        target = company_nodes.get(item.company_key, "")
        source = source_records.get(item.source_id, {})
        metadata = {k: _text(item[k]) or None for k in ("appointment_key", "raw_designation", "appointment_status", "appointment_date", "cessation_date", "source_id", "evidence_locator", "verification_status")}
        metadata.update({"snapshot_date": item.snapshot_date, "observed_as_of": _text(source.get("period_end_date")) or None, "is_fallback": _bool(source.get("is_fallback")), "unit": "relationship", "role_classification": json.loads(item.role_classification_json)})
        board_rows.append({
            "edge_id": f"bm_{item.appointment_key}", "source_id": item.director_key,
            "target_id": target, "edge_type": "board_member", "weight": 1.0,
            "year": int(item.snapshot_date[:4]),
            "metadata_json": json.dumps(metadata, sort_keys=True),
        })
    if board_rows:
        edges = pd.concat([edges, pd.DataFrame(board_rows, columns=edges.columns)], ignore_index=True)
    # Repair legacy rows that predate mandatory edge IDs with a content-derived ID.
    missing_edge_id = edges.edge_id.isna() | edges.edge_id.astype("string").str.strip().eq("").fillna(True)
    for index, item in edges[missing_edge_id].iterrows():
        edges.at[index, "edge_id"] = _stable_key(
            "EDGE", item.get("edge_type"), item.get("source_id"), item.get("target_id"),
            item.get("year"), item.get("metadata_json"),
        )
    nodes = nodes.drop_duplicates("node_id", keep="last").sort_values("node_id", kind="stable").reset_index(drop=True)
    edges = edges.drop_duplicates("edge_id", keep="last").sort_values("edge_id", kind="stable").reset_index(drop=True)
    dangling = set(edges.source_id).union(edges.target_id) - set(nodes.node_id)
    if dangling: raise ValueError(f"Cannot publish graph with dangling endpoints: {sorted(dangling)}")
    nodes.to_parquet(nodes_path, index=False)
    edges.to_parquet(edges_path, index=False)
    _write_board_metrics(nodes, edges, output_dir / "board_metrics.parquet")


def _write_board_metrics(nodes: pd.DataFrame, edges: pd.DataFrame, path: Path) -> None:
    from graph_utils import topology
    graph = topology(nodes, edges[edges.edge_type == "board_member"])
    between = nx.betweenness_centrality(graph, normalized=True) if len(graph) else {}
    pd.DataFrame([{
        "node_id": node_id, "board_degree": int(graph.degree(node_id)),
        "board_betweenness_centrality": round(float(between.get(node_id, 0.0)), 12),
    } for node_id in sorted(graph.nodes)]).to_parquet(path, index=False)


def publish(input_path: Path = DEFAULT_INPUT, output_dir: Path = DEFAULT_OUTPUT, *, require_complete: bool = False, derive: bool = True) -> dict[str, pd.DataFrame]:
    bundle = load_reviewed(input_path)
    frames = canonicalize(bundle)
    errors = validation_errors(frames, require_complete=require_complete)
    if errors: raise ValueError("Director data validation failed:\n- " + "\n- ".join(errors))
    output_dir.mkdir(parents=True, exist_ok=True)
    for name, frame in frames.items():
        frame.to_parquet(output_dir / f"{name}.parquet", index=False)
    report = {
        "snapshot_date": _text(bundle.get("snapshot_date")) or SNAPSHOT_DATE,
        "nifty100_company_count": int(frames["company_universe"].in_nifty100.sum()),
        "reviewed_complete_count": int(frames["company_universe"].coverage_status.isin({"reviewed_complete", "reviewed_current", "reviewed_fallback"}).sum()),
        "reviewed_current_count": int((frames["company_universe"].coverage_status == "reviewed_current").sum()),
        "reviewed_fallback_count": int((frames["company_universe"].coverage_status == "reviewed_fallback").sum()),
        "research_pending_count": int((frames["company_universe"].coverage_status == "research_pending").sum()),
        "director_count": len(frames["directors"]), "appointment_count": len(frames["board_appointments"]),
        "committee_membership_count": len(frames["board_committees"]),
        "provisional_identity_count": int(frames["directors"].is_provisional.sum()),
        "fallback_source_count": int(frames["director_sources"].is_fallback.sum()),
        "unresolved_candidates": bundle.get("unresolved_candidates", []),
        "exceptions": bundle.get("exceptions", []),
    }
    (output_dir / "director_review_report.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    if derive: derive_graph(frames, output_dir)
    return frames


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--require-complete", action="store_true")
    parser.add_argument("--no-derive-graph", action="store_true")
    args = parser.parse_args()
    frames = publish(args.input, args.output_dir, require_complete=args.require_complete, derive=not args.no_derive_graph)
    print("Published " + ", ".join(f"{name}={len(frame)}" for name, frame in frames.items()))


if __name__ == "__main__":
    main()
