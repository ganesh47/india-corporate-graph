import pandas as pd

from coverage_report import reachability


def test_reachability_counts_company_pairs_and_excludes_former_links():
    nodes = pd.DataFrame({"node_id": ["A", "B", "C", "D", "FORMER"]})
    edges = pd.DataFrame([
        ["1", "D", "A", "board_member", 1, 2026, '{"appointment_status":"current"}'],
        ["2", "D", "B", "board_member", 1, 2026, '{"appointment_status":"current"}'],
        ["3", "FORMER", "C", "board_member", 1, 2026, '{"appointment_status":"former"}'],
        ["4", "FORMER", "B", "board_member", 1, 2026, '{"appointment_status":"former"}'],
    ], columns=["edge_id", "source_id", "target_id", "edge_type", "weight", "year", "metadata_json"])
    report = reachability(nodes, edges, ["C", "B", "A"])
    assert report["possible_company_pairs"] == 3
    assert report["connected_company_pairs"] == 1
    assert report["shortest_hop_distribution"] == {"2": 1}
    assert report["largest_component_company_count"] == 2
    assert report["single_company_components"] == 1
    assert report == reachability(nodes.iloc[::-1], edges.iloc[::-1], ["A", "B", "C"])
