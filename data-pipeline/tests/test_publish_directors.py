import hashlib
import json
from pathlib import Path

import pandas as pd
import pytest

from publish_directors import _write_board_metrics, canonicalize, normalize_role, publish, validation_errors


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


@pytest.mark.parametrize("dummy_din", ["00000000", "00000001", "99999999"])
def test_exchange_dummy_dins_are_company_scoped(dummy_din):
    bundle = fixture_bundle()
    bundle["directors"][1]["din"] = dummy_din
    frames = canonicalize(bundle)
    provisional = frames["directors"][frames["directors"].canonical_name == "Foreign Director"].iloc[0]
    assert provisional.is_provisional
    assert provisional.director_key.startswith("PROV_")


@pytest.mark.parametrize(("role", "expected"), [
    ("Executive Promoter, Chairman & MD", (True, False, True, True)),
    ("Non-Executive Independent Director", (False, True, False, False)),
    ("NINED(C)", (False, False, False, True)),
])
def test_role_normalization(role, expected):
    actual = normalize_role(role)
    assert tuple(actual.values()) == expected


def test_dates_are_normalized_to_iso_and_invalid_dates_fail():
    bundle = fixture_bundle()
    bundle["board_appointments"][0]["appointment_date"] = "09-Aug-2024"
    bundle["board_appointments"][0]["appointment_date_reason"] = None
    frames = canonicalize(bundle)
    assert frames["board_appointments"].iloc[0].appointment_date == "2024-08-09"
    bundle["board_appointments"][0]["appointment_date"] = "09/08/2024"
    with pytest.raises(ValueError, match="Invalid date"):
        canonicalize(bundle)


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


def test_complete_mode_accepts_documented_research_pending_status():
    bundle = fixture_bundle()
    base = bundle["company_universe"][0]
    bundle["company_universe"] = []
    for index in range(100):
        item = {**base, "company_key": f"C{index:03}", "nse_symbol": f"S{index:03}", "source_id": "SRC_ONE"}
        if index:
            item.update(coverage_status="research_pending", coverage_note="Primary-source roster review is pending")
        bundle["company_universe"].append(item)
    bundle["board_appointments"][0]["company_key"] = "C000"
    bundle["director_sources"][0]["company_key"] = "C000"
    assert validation_errors(canonicalize(bundle), require_complete=True) == []


def test_board_metrics_exclude_ceased_appointments(tmp_path: Path):
    nodes = pd.DataFrame({"node_id": ["COMPANY", "CURRENT", "FORMER"]})
    edges = pd.DataFrame([
        {"edge_type": "board_member", "source_id": "CURRENT", "target_id": "COMPANY", "metadata_json": json.dumps({"appointment_status": "current"})},
        {"edge_type": "board_member", "source_id": "FORMER", "target_id": "COMPANY", "metadata_json": json.dumps({"appointment_status": "former"})},
    ])
    output = tmp_path / "board_metrics.parquet"
    _write_board_metrics(nodes, edges, output)
    metrics = pd.read_parquet(output).set_index("node_id")
    assert metrics.at["COMPANY", "board_degree"] == 1
    assert metrics.at["CURRENT", "board_degree"] == 1
    assert metrics.at["FORMER", "board_degree"] == 0


@pytest.mark.parametrize("role", ["Non-Executive Non-Independent Director", "Non–Executive Non–Independent Director", "NINED(C)"])
def test_role_negation_overrides_stale_boolean_flags(role):
    bundle = fixture_bundle()
    bundle["board_appointments"][0].update(raw_designation=role, is_independent=True, is_executive=True)
    row = canonicalize(bundle)["board_appointments"].iloc[0]
    assert not row.is_independent and not row.is_executive
    assert json.loads(row.role_classification_json)["is_independent"] == "confirmed_negative"


def test_unicode_negation_is_enforced_by_validator():
    bundle = fixture_bundle()
    bundle["board_appointments"][0]["raw_designation"] = "Non‑Independent Director"
    frames = canonicalize(bundle)
    frames["board_appointments"].loc[0, "is_independent"] = True
    assert "non-independent role is marked independent" in validation_errors(frames)


def test_undisclosed_role_is_distinct_from_confirmed_negative():
    bundle = fixture_bundle()
    bundle["board_appointments"][0]["raw_designation"] = "Director"
    row = canonicalize(bundle)["board_appointments"].iloc[0]
    assert json.loads(row.role_classification_json)["is_independent"] == "not_disclosed"


def test_dummy_din_cannot_claim_verified_identity():
    bundle = fixture_bundle()
    bundle["directors"][1].update(din="00000000", identity_status="verified_din_primary_source")
    row = canonicalize(bundle)["directors"].query("is_provisional").iloc[0]
    assert pd.isna(row.din)
    assert row.identity_status == "company_scoped_provisional_no_din"
