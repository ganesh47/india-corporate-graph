"""Canonical, unweighted topology shared by community and metric publishers."""
import json
import networkx as nx
import pandas as pd


def structural_edges(edges: pd.DataFrame) -> pd.DataFrame:
    if edges.empty:
        return edges.copy()
    active = edges[edges.apply(lambda row: row.edge_type != "board_member" or json.loads(row.metadata_json).get("appointment_status") == "current", axis=1)]
    sort_fields = [field for field in ["source_id", "target_id", "edge_type", "year", "edge_id"] if field in active]
    return active.sort_values(sort_fields, kind="stable").drop_duplicates(["source_id", "target_id"])


def topology(nodes: pd.DataFrame, edges: pd.DataFrame, *, directed: bool = False) -> nx.Graph:
    graph = nx.DiGraph() if directed else nx.Graph()
    graph.add_nodes_from(sorted(nodes.node_id))
    graph.add_edges_from(structural_edges(edges)[["source_id", "target_id"]].itertuples(index=False, name=None))
    return graph
