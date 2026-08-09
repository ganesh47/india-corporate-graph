import hashlib
import json
from pathlib import Path

import pandas as pd
import pytest

from publish_directors import canonicalize, normalize_role, publish, validation_errors


def fixture_bundle() -> dict:
    return {
        "snapshot_date": "2026-08-09",
        "company_universe": [{
            "company_key": "CIN_ONE", "cin": "L00000AA2000PLC000001", "nse_symbol": "ONE",
            "legal_name": "One Limited", "display_name": "One", "aliases": ["One Ltd"],
            "in_nifty100": True, "is_external": False, "coverage_status": "reviewed_complete",
            "source_id": "SRC_ONE",
        }],
        "directors": [
            {"din": "123", "canonical_name": "A Director", "aliases": []},
            {"din": "99999999", "company_key": "CIN_ONE", "canonical_name": "Foreign Director"},
        ],
        "board_appointments": [
            {"company_key": "CIN_ONE", "director_key": "DIN_00000123", "raw_designation": "Independent Chairperson", "appointment_status": "current", "appointment_date": None, "appointment_date_reason": "not_disclosed", "reappointment_date": None, "reappointment_date_reason": "not_disclosed", "cessation_date": None, "cessation_date_reason": "not_applicable_current", "source_id": "SRC_ONE", "evidence_locator": "p. 10", "verification_status": "reviewed"},
        ],
        "board_committees": [],
        "director_sources": [{"source_id": "SRC_ONE", "company_key": "CIN_ONE", "canonical_url": "https://example.com/report.pdf", "source_type": "governance_filing", "reporting_period": "Q1 FY2026-27", "review_status": "reviewed", "is_fallback": False}],
        "unresolved_candidates": [],
    }


def test_din_and_provisional_identity_are_stable_and_isolated():
    frames = canonicalize(fixture_bundle())
    assert frames["directors"].iloc[0].director_key == "DIN_00000123"
    provisional = frames["directors"][frames["directors"].is_provisional].iloc[0]
    assert provisional.director_key.startswith("PROV_")
    assert provisional.director_key != "DIN_99999999"


@pytest.mark.parametrize(("role", "expected"), [
    ("Executive Promoter, Chairman & MD", (True, False, True, True)),
    ("Non-Executive Independent Director", (False, True, False, False)),
    ("NINED(C)", (False, False, False, True)),
])
def test_role_normalization(role, expected):
    actual = normalize_role(role)
    assert tuple(actual.values()) == expected


def test_validation_rejects_unresolved_links_and_conflicts():
    bundle = fixture_bundle()
    bundle["board_appointments"][0]["director_key"] = "DIN_UNKNOWN"
    frames = canonicalize(bundle)
    assert any("missing directors" in error for error in validation_errors(frames))


def test_validation_rejects_duplicate_stable_keys():
    bundle = fixture_bundle()
    bundle["board_appointments"].append(dict(bundle["board_appointments"][0]))
    assert any("appointment_key contains duplicates" in error for error in validation_errors(canonicalize(bundle)))


def test_aliases_are_canonical_json():
    bundle = fixture_bundle()
    bundle["company_universe"][0]["aliases"] = ["Zeta", "Alpha", "Zeta"]
    frames = canonicalize(bundle)
    assert frames["company_universe"].iloc[0].aliases_json == '["Alpha", "Zeta"]'


def test_publish_is_byte_deterministic(tmp_path: Path):
    source = tmp_path / "reviewed.json"
    source.write_text(json.dumps(fixture_bundle()), encoding="utf-8")
    publish(source, tmp_path, derive=False)
    first = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in tmp_path.glob("*.parquet")}
    publish(source, tmp_path, derive=False)
    second = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in tmp_path.glob("*.parquet")}
    assert first == second


def test_complete_mode_accepts_documented_source_exception():
    bundle = fixture_bundle()
    base = bundle["company_universe"][0]
    bundle["company_universe"] = []
    for index in range(100):
        item = {**base, "company_key": f"C{index:03}", "nse_symbol": f"S{index:03}", "source_id": "SRC_ONE"}
        if index:
            item.update(coverage_status="unavailable_exception", coverage_note="Official source unavailable as of snapshot")
        bundle["company_universe"].append(item)
    bundle["board_appointments"][0]["company_key"] = "C000"
    bundle["director_sources"][0]["company_key"] = "C000"
    assert validation_errors(canonicalize(bundle), require_complete=True) == []
