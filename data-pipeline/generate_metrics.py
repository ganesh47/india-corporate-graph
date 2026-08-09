"""Generate graph_metrics.parquet — NetworkX centrality + community IDs."""
import json
import pandas as pd
import networkx as nx


def generate_metrics(
    nodes_df: pd.DataFrame,
    edges_df: pd.DataFrame,
    communities_df: pd.DataFrame,
    output_dir: str = "../public/data",
) -> pd.DataFrame:
    # Build undirected graph from all edges (collapse multi-year to unique pairs)
    G = nx.Graph()
    for _, n in nodes_df.iterrows():
        G.add_node(n["node_id"])
    active_edges = edges_df[
        edges_df.apply(
            lambda row: row["edge_type"] != "board_member"
            or (json.loads(row["metadata_json"]).get("appointment_status") or "current") == "current",
            axis=1,
        )
    ]
    unique_edges = active_edges[["source_id", "target_id", "weight"]].drop_duplicates(
        subset=["source_id", "target_id"]
    )
    for _, e in unique_edges.iterrows():
        G.add_edge(e["source_id"], e["target_id"], weight=float(e["weight"]))

    # Also build directed graph for in/out degree
    DG = nx.DiGraph()
    for _, n in nodes_df.iterrows():
        DG.add_node(n["node_id"])
    for _, e in unique_edges.iterrows():
        DG.add_edge(e["source_id"], e["target_id"], weight=float(e["weight"]))

    print("Computing betweenness centrality…")
    betweenness = nx.betweenness_centrality(G, normalized=True, weight="weight")
    print("Computing PageRank…")
    pagerank = nx.pagerank(G, weight="weight")
    print("Computing clustering…")
    clustering = nx.clustering(G)
    degree = dict(G.degree())
    in_deg = dict(DG.in_degree())
    out_deg = dict(DG.out_degree())

    # Join community IDs
    comm_map = dict(zip(communities_df["node_id"], communities_df["community_id"]))

    rows = []
    for node_id in G.nodes():
        rows.append({
            "node_id": node_id,
            "degree": degree.get(node_id, 0),
            "in_degree": in_deg.get(node_id, 0),
            "out_degree": out_deg.get(node_id, 0),
            "betweenness_centrality": betweenness.get(node_id, 0.0),
            "pagerank": pagerank.get(node_id, 0.0),
            "clustering_coefficient": clustering.get(node_id, 0.0),
            "community_id": comm_map.get(node_id, -1),
        })

    df = pd.DataFrame(rows)
    out = f"{output_dir}/graph_metrics.parquet"
    df.to_parquet(out, index=False)
    print(f"graph_metrics.parquet: {len(df)} rows → {out}")
    return df


if __name__ == "__main__":
    nodes_df = pd.read_parquet("../public/data/nodes.parquet")
    edges_df = pd.read_parquet("../public/data/edges.parquet")
    communities_df = pd.read_parquet("../public/data/communities.parquet")
    generate_metrics(nodes_df, edges_df, communities_df)
