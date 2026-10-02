import hashlib
import json
from pathlib import Path

import pandas as pd
import pytest

import generate_graph
from generate_communities import generate_communities
from generate_metrics import generate_metrics
from graph_utils import structural_edges
from publish_corporate import ROOT, EDGE_COLUMNS, RELATION_COLUMNS, OWNERSHIP_COLUMNS, source_union, typed, validation_errors
from publish_directors import SCHEMAS


def small_graph():
    nodes = pd.DataFrame({"node_id": ["C", "A", "B", "FORMER"], "node_type": ["company", "company", "director", "director"], "name": ["C", "A", "B", "Former"], "sector": ["", "Tech", "", ""], "market_cap_cr": [None, 12.0, 0, 0]})
    edges = pd.DataFrame([
        {"edge_id": "1", "source_id": "A", "target_id": "C", "edge_type": "subsidiary", "year": 2025, "weight": 90.0, "metadata_json": "{}"},
        {"edge_id": "2", "source_id": "B", "target_id": "A", "edge_type": "board_member", "year": 2026, "weight": 1.0, "metadata_json": '{"appointment_status":"current"}'},
        {"edge_id": "3", "source_id": "FORMER", "target_id": "C", "edge_type": "board_member", "year": 2026, "weight": 1.0, "metadata_json": '{"appointment_status":"former"}'},
    ], columns=EDGE_COLUMNS)
    return nodes, edges


def test_metrics_ignore_percentages_and_exclude_former_appointments(tmp_path):
    nodes, edges = small_graph()
    mapping = generate_communities(nodes, edges, tmp_path)
    original = generate_metrics(nodes, edges, mapping, tmp_path)
    edges["weight"] = 1.0
    repeated = generate_metrics(nodes.sample(frac=1, random_state=2), edges.sample(frac=1, random_state=4), mapping, tmp_path)
    pd.testing.assert_frame_equal(original, repeated)
    assert original.set_index("node_id").at["FORMER", "degree"] == 0
    assert original.set_index("node_id").at["A", "degree"] == 2


def test_communities_are_byte_deterministic_under_input_reordering(tmp_path):
    nodes, edges = small_graph()
    mapping = generate_communities(nodes, edges, tmp_path)
    first = (tmp_path / "node_communities.parquet").read_bytes()
    pd.testing.assert_frame_equal(mapping, generate_communities(nodes.iloc[::-1], edges.iloc[::-1], tmp_path))
    assert first == (tmp_path / "node_communities.parquet").read_bytes()
    stats = pd.read_parquet(tmp_path / "communities.parquet")
    assert stats.market_cap_missing_count.sum() == 1


def test_empty_topology_and_standalone_mapping_contract(tmp_path):
    nodes, _ = small_graph()
    empty = pd.DataFrame(columns=EDGE_COLUMNS)
    assert structural_edges(empty).empty
    mapping = generate_communities(nodes, empty, tmp_path)
    assert len(generate_metrics(nodes, empty, mapping, tmp_path)) == 4
    with pytest.raises(ValueError, match="node_communities"):
        generate_metrics(nodes, empty, pd.read_parquet(tmp_path / "communities.parquet"), tmp_path)


def test_failed_rebuild_preserves_previous_output(tmp_path, monkeypatch):
    output = tmp_path / "published"
    output.mkdir()
    (output / "sentinel.txt").write_text("previous valid data")
    def fail(stage, financial_input):
        (stage / "partial.parquet").write_bytes(b"broken")
        raise ValueError("validation rejected stage")
    monkeypatch.setattr(generate_graph, "build", fail)
    with pytest.raises(ValueError, match="rejected"):
        generate_graph.rebuild(output)
    assert {p.name for p in output.iterdir()} == {"sentinel.txt"}
    assert (output / "sentinel.txt").read_text() == "previous valid data"


def test_compare_mismatch_does_not_promote_output(tmp_path, monkeypatch):
    output = tmp_path / "published"
    output.mkdir()
    (output / "sentinel.txt").write_text("old")
    monkeypatch.setattr(generate_graph, "build", lambda stage, _: (stage / "sentinel.txt").write_text("new"))
    with pytest.raises(ValueError, match="differs"):
        generate_graph.rebuild(output, compare_with=output)
    assert (output / "sentinel.txt").read_text() == "old"


def test_all_legacy_claims_have_individual_outcomes_and_originals_are_preserved():
    reviewed = json.loads((ROOT / "research/corporate_reviewed.json").read_text())
    legacy = json.loads((ROOT / "research/legacy_corporate_claims.json").read_text())["original_records"]
    expected = {r["edge_type"] + ":" + r["source_id"] + ":" + r["target_id"] for r in legacy}
    assert expected == {r["claim_key"] for r in reviewed["claim_reviews"]}
    assert len(expected) == 82 and len(reviewed["legacy_quarantine"]) == 146
    preserved = {r["edge_id"]: r for r in reviewed["legacy_quarantine"]}
    for row in legacy:
        assert {key: preserved[row["edge_id"]][key] for key in row} == row
    for source in reviewed["sources"]:
        archive = ROOT / source["archive_path"]
        assert hashlib.sha256(archive.read_bytes()).hexdigest() == source["archive_sha256"]
        assert source["archive_kind"] == "review_summary"
    assert not any(r["relationship_subtype"].startswith("family") for r in reviewed["relationships"])
    assert not any(r["edge_type"] == "promoter_holding" for r in reviewed["relationships"])


@pytest.mark.parametrize(("table", "field", "value", "expected"), [
    ("relationships", "verification_status", "unverified", "contains unverified facts"),
    ("relationships", "observed_as_of", "2026-08-10", "observation exceeds pinned cutoff"),
    ("ownership", "holding_pct", 101.0, "require valid percentages"),
    ("relationships", "relationship_subtype", "internal_auditor", "must distinguish statutory scope"),
])
def test_corporate_validator_rejects_unverified_or_misrepresented_facts(table, field, value, expected):
    bundle = json.loads((ROOT / "research/corporate_reviewed.json").read_text())
    relationships = typed(bundle["relationships"], RELATION_COLUMNS, {"value"})
    ownership = typed(bundle["ownership_summaries"], OWNERSHIP_COLUMNS, {"holding_pct"})
    node_ids = set(relationships.subject_node_id) | set(relationships.object_node_id) | set(ownership.company_node_id)
    nodes = pd.DataFrame({"node_id": sorted(node_ids)})
    sources = source_union(pd.DataFrame(columns=SCHEMAS["director_sources"]), bundle["sources"])
    assert validation_errors(bundle, nodes, sources, relationships, ownership) == []
    frame = relationships if table == "relationships" else ownership
    index = relationships[relationships.edge_type.eq("same_auditor")].index[0] if field == "relationship_subtype" else frame.index[0]
    frame.at[index, field] = value
    assert any(expected in error for error in validation_errors(bundle, nodes, sources, relationships, ownership))


def test_group_affiliations_have_primary_sources_and_separate_dates():
    bundle = json.loads((ROOT / "research/group_affiliations.json").read_text())
    sources = {row["source_id"]: row for row in bundle["sources"]}
    assert {row["group_name"] for row in bundle["affiliations"]} == {"Tata", "Adani", "Aditya Birla", "Bajaj", "HDFC"}
    for row in bundle["affiliations"]:
        source = sources[row["group_source_id"]]
        assert row["group_as_of_date"] == source["observed_as_of"]
        assert "no direct ownership" in row["group_relationship_scope"]
        assert source["source_type"] == "issuer_group_disclosure"
        assert hashlib.sha256((ROOT / source["archive_path"]).read_bytes()).hexdigest() == source["archive_sha256"]
    current = {row["node_id"]: row["group_as_of_date"] for row in bundle["affiliations"] if row["group_as_of_date"] == "2026-10-02"}
    assert current == {"TMCV.NS": "2026-10-02", "TMPV.NS": "2026-10-02"}


@pytest.mark.parametrize(("module", "function"), [("generate_edges", "build_subsidiary_edges"), ("fetch_audit_firms", "assign_auditor"), ("generate_real_board_data", "main")])
def test_retired_writers_cannot_regenerate_unverified_edges(module, function):
    import importlib
    with pytest.raises(RuntimeError, match="retired"):
        getattr(importlib.import_module(module), function)()
