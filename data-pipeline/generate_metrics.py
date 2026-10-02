"""Publish unweighted structural centrality with explicit community mapping."""
from pathlib import Path
import networkx as nx
import pandas as pd
from graph_utils import topology


def generate_metrics(nodes_df: pd.DataFrame, edges_df: pd.DataFrame, communities_df: pd.DataFrame, output_dir: str | Path = "../public/data") -> pd.DataFrame:
    if not {"node_id", "community_id"}.issubset(communities_df.columns):
        raise ValueError("Metrics require node_communities.parquet, not the community summary")
    graph = topology(nodes_df, edges_df)
    directed = topology(nodes_df, edges_df, directed=True)
    between = nx.betweenness_centrality(graph, normalized=True, weight=None)
    rank = nx.pagerank(graph, weight=None) if len(graph) else {}
    clustering = nx.clustering(graph)
    community = dict(zip(communities_df.node_id, communities_df.community_id))
    if set(community) != set(graph):
        raise ValueError("Community mapping does not cover exactly the graph nodes")
    result = pd.DataFrame([{"node_id": node, "degree": int(graph.degree(node)), "in_degree": int(directed.in_degree(node)), "out_degree": int(directed.out_degree(node)), "betweenness_centrality": float(between[node]), "pagerank": float(rank[node]), "clustering_coefficient": float(clustering[node]), "community_id": int(community[node])} for node in sorted(graph)])
    # Suppress platform-dependent last-bit differences from sparse linear
    # algebra while retaining substantially more precision than UI ranking uses.
    fields = ["betweenness_centrality", "pagerank", "clustering_coefficient"]
    result[fields] = result[fields].round(12)
    result.to_parquet(Path(output_dir) / "graph_metrics.parquet", index=False)
    return result


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parent.parent / "public/data")
    args = parser.parse_args()
    generate_metrics(pd.read_parquet(args.output_dir / "nodes.parquet"), pd.read_parquet(args.output_dir / "edges.parquet"), pd.read_parquet(args.output_dir / "node_communities.parquet"), args.output_dir)
