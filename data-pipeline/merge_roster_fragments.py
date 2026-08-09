#!/usr/bin/env python3
"""Deterministically merge independently reviewed roster fragments.

Fragments replace roster facts only for their declared ``company_keys``.  This
keeps multi-agent research isolated while making the checked-in reviewed bundle
the single publishable source of truth.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
DEFAULT_BUNDLE = ROOT / "research" / "directors_reviewed.json"
DEFAULT_FRAGMENTS = ROOT / "research" / "fragments"
DUMMY_DINS = {None, "", "00000000", "00000001", "99999999"}


def _keyed(rows: list[dict[str, Any]], key: str) -> dict[str, dict[str, Any]]:
    return {str(row[key]): row for row in rows}


def _dedupe(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    for row in rows:
        token = json.dumps(row, ensure_ascii=False, sort_keys=True)
        found[token] = row
    return [found[token] for token in sorted(found)]


def _stable_key(prefix: str, *parts: Any) -> str:
    value = "\x1f".join("" if part is None else str(part).strip() for part in parts)
    return f"{prefix}_{hashlib.sha256(value.encode('utf-8')).hexdigest()[:20]}"


def _appointment(company_key: str, source_id: str, row: list[Any] | dict[str, Any], *, former: bool = False) -> tuple[dict[str, Any], dict[str, Any]]:
    if isinstance(row, list):
        values = row + [None] * (6 - len(row))
        name, din, designation, appointed, reappointed, ceased = values[:6]
        status = "former" if former else "current"
    else:
        name, din, designation = row.get("name"), row.get("din"), row.get("raw_designation")
        appointed, reappointed, ceased = row.get("appointment_date"), row.get("reappointment_date"), row.get("cessation_date")
        status = row.get("status") or ("former" if former else "current")
    din = str(din).zfill(8) if din not in (None, "") else None
    director_key = f"DIN_{din}" if din not in DUMMY_DINS else _stable_key("PROV", company_key, name)
    director = {
        "director_key": director_key, "din": din, "canonical_name": name, "aliases": [],
        "identity_status": "verified_din_in_primary_filing" if din not in DUMMY_DINS else "company_scoped_provisional_no_din",
    }
    appointment = {
        "company_key": company_key, "director_key": director_key, "raw_designation": designation,
        "appointment_status": status, "appointment_date": appointed,
        "appointment_date_reason": None if appointed else "not_disclosed_in_reviewed_source",
        "reappointment_date": reappointed,
        "reappointment_date_reason": None if reappointed else "not_disclosed_in_reviewed_source",
        "cessation_date": ceased,
        "cessation_date_reason": None if ceased else ("not_applicable_current_at_source_period" if status == "current" else "not_disclosed_in_reviewed_source"),
        "source_id": source_id, "evidence_locator": "Board composition table",
        "verification_status": "verified_at_primary_source_period",
    }
    return director, appointment


def _normalize_fragment(fragment: dict[str, Any]) -> dict[str, Any]:
    """Accept the canonical fragment shape and compact researcher formats."""
    if "company_keys" in fragment:
        return fragment
    normalized: dict[str, Any] = {
        "company_keys": [], "company_universe_updates": [], "director_sources": [],
        "directors": [], "board_appointments": [], "board_committees": [],
        "exceptions": [], "unresolved_candidates": [],
    }
    if "companies" in fragment:  # Compact batch-B format.
        for company in fragment["companies"]:
            key, source_id = company["company_key"], company["source_id"]
            is_fallback = company["coverage_status"] == "reviewed_fallback"
            normalized["company_keys"].append(key)
            normalized["company_universe_updates"].append({
                "company_key": key, "coverage_status": company["coverage_status"],
                "coverage_note": company.get("coverage_note") or (
                    "Complete primary-source board roster published; preferred-quarter filing was not available, so this is labeled fallback."
                    if is_fallback else
                    "Complete primary-source board roster published from a current issuer source."
                ),
                "source_id": source_id,
            })
            normalized["director_sources"].append({
                "source_id": source_id, "company_key": key, "canonical_url": company["source_url"],
                "source_type": company["source_type"], "reporting_period": company["reporting_period"],
                "period_end_date": company.get("period_end_date"),
                "retrieved_at": company.get("retrieved_at", fragment["snapshot_date"]),
                "verified_at": company.get("verified_at", fragment["snapshot_date"]),
                "document_sha256": company.get("document_sha256"),
                "evidence_locator": company["evidence_locator"],
                "review_status": company.get("review_status") or ("primary_verified_fallback" if is_fallback else "primary_verified_current"),
                "is_fallback": is_fallback,
                "staleness_reason": company.get("staleness_reason") or (
                    "Preferred quarter ended 2026-06-30 was not available in the reviewed source."
                    if is_fallback else None
                ),
            })
            for row in company.get("roster", []):
                director, appointment = _appointment(key, source_id, row)
                normalized["directors"].append(director); normalized["board_appointments"].append(appointment)
            for row in company.get("former_current_period", []):
                director, appointment = _appointment(key, source_id, row, former=True)
                normalized["directors"].append(director); normalized["board_appointments"].append(appointment)
        for item in fragment.get("unresolved", []):
            key = item["company_key"]
            normalized["company_keys"].append(key)
            normalized["company_universe_updates"].append({
                "company_key": key, "coverage_status": "research_pending", "coverage_note": item["reason"], "source_id": None,
            })
            normalized["exceptions"].append({"company_key": key, "exception_type": "research_pending", "note": item["reason"]})
            normalized["unresolved_candidates"].append(item)
        return normalized
    if "rosters" in fragment:  # Compact batch-C format.
        coverage = {row["company_key"]: row for row in fragment.get("coverage", [])}
        source_map = {row["source_id"]: row for row in fragment.get("sources", [])}
        for roster in fragment["rosters"]:
            key, source_id = roster["company_key"], roster["source_id"]
            normalized["company_keys"].append(key)
            normalized["company_universe_updates"].append(coverage[key])
            normalized["director_sources"].append(source_map[source_id])
            for row in roster.get("directors", []):
                director, appointment = _appointment(key, source_id, row)
                normalized["directors"].append(director); normalized["board_appointments"].append(appointment)
        for item in fragment.get("unresolved", []):
            key, reason = item["company_key"], item["reason"]
            normalized["company_keys"].append(key)
            normalized["company_universe_updates"].append({"company_key": key, "coverage_status": "research_pending", "coverage_note": reason, "source_id": None})
            normalized["exceptions"].append({"company_key": key, "exception_type": "research_pending", "note": reason})
            normalized["unresolved_candidates"].append(item)
        return normalized
    raise ValueError("Unsupported roster fragment schema")


def merge(bundle_path: Path, fragments_dir: Path) -> dict[str, Any]:
    bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
    companies = _keyed(bundle.get("company_universe", []), "company_key")
    sources = _keyed(bundle.get("director_sources", []), "source_id")
    directors = _keyed(bundle.get("directors", []), "director_key")
    appointments = list(bundle.get("board_appointments", []))
    committees = list(bundle.get("board_committees", []))
    exceptions = list(bundle.get("exceptions", []))
    unresolved = list(bundle.get("unresolved_candidates", []))

    for path in sorted(fragments_dir.glob("rosters_*.json")):
        fragment = _normalize_fragment(json.loads(path.read_text(encoding="utf-8")))
        scope = set(fragment.get("company_keys", []))
        if not scope:
            raise ValueError(f"{path} does not declare company_keys")
        unknown = scope - set(companies)
        if unknown:
            raise ValueError(f"{path} references companies outside the universe: {sorted(unknown)}")

        for update in fragment.get("company_universe_updates", []):
            key = update["company_key"]
            if key not in scope:
                raise ValueError(f"{path} updates {key} outside its declared scope")
            # Null source IDs on pending rows must not discard the official
            # constituent-list provenance already attached to the company.
            companies[key].update({k: v for k, v in update.items() if v is not None})
        sources.update(_keyed(fragment.get("director_sources", []), "source_id"))
        directors.update(_keyed(fragment.get("directors", []), "director_key"))

        appointments = [row for row in appointments if row.get("company_key") not in scope]
        appointments.extend(fragment.get("board_appointments", []))
        committees = [row for row in committees if row.get("company_key") not in scope]
        committees.extend(fragment.get("board_committees", []))
        exceptions = [row for row in exceptions if row.get("company_key") not in scope]
        exceptions.extend(fragment.get("exceptions", []))
        unresolved = [row for row in unresolved if row.get("company_key") not in scope]
        unresolved.extend(fragment.get("unresolved_candidates", []))

    active_directors = {row["director_key"] for row in appointments + committees}
    director_companies: dict[str, set[str]] = {}
    for row in appointments + committees:
        director_companies.setdefault(row["director_key"], set()).add(row["company_key"])
    for key in active_directors:
        if directors[key].get("din") in DUMMY_DINS:
            scopes = sorted(director_companies.get(key, set()))
            if len(scopes) != 1:
                raise ValueError(f"Provisional director {key} must be scoped to exactly one company; got {scopes}")
            directors[key]["company_key"] = scopes[0]
    bundle["company_universe"] = [companies[key] for key in sorted(companies)]
    bundle["director_sources"] = [sources[key] for key in sorted(sources)]
    bundle["directors"] = [directors[key] for key in sorted(active_directors)]
    bundle["board_appointments"] = sorted(appointments, key=lambda row: (row["company_key"], row["director_key"], row.get("appointment_status", ""), row.get("source_id", "")))
    bundle["board_committees"] = sorted(committees, key=lambda row: (row["company_key"], row["director_key"], row.get("committee_name", ""), row.get("committee_role", "")))
    bundle["exceptions"] = sorted(exceptions, key=lambda row: (row.get("company_key", ""), row.get("exception_type", "")))
    bundle["unresolved_candidates"] = _dedupe(unresolved)
    bundle_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    return bundle


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, default=DEFAULT_BUNDLE)
    parser.add_argument("--fragments-dir", type=Path, default=DEFAULT_FRAGMENTS)
    args = parser.parse_args()
    bundle = merge(args.bundle, args.fragments_dir)
    print(
        f"Merged companies={len(bundle['company_universe'])}, "
        f"directors={len(bundle['directors'])}, appointments={len(bundle['board_appointments'])}"
    )


if __name__ == "__main__":
    main()
