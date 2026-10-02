"""Publish deterministic NetworkX Louvain communities on accepted topology."""
from pathlib import Path
import networkx as nx
import pandas as pd
from graph_utils import topology


def generate_communities(nodes_df: pd.DataFrame, edges_df: pd.DataFrame, output_dir: str | Path = "../public/data") -> pd.DataFrame:
    output = Path(output_dir)
    output.mkdir(parents=True, exist_ok=True)
    graph = topology(nodes_df, edges_df)
    if graph.number_of_edges():
        clusters = nx.community.louvain_communities(graph, weight=None, seed=42)
    else:
        clusters = [{node} for node in graph]
    clusters = sorted((sorted(cluster) for cluster in clusters), key=lambda cluster: tuple(cluster))
    mapping = pd.DataFrame([(node, index) for index, cluster in enumerate(clusters) for node in cluster], columns=["node_id", "community_id"]).sort_values("node_id", kind="stable").reset_index(drop=True)
    merged = nodes_df.merge(mapping, on="node_id", validate="one_to_one")
    rows = []
    for community_id, group in merged.groupby("community_id", sort=True):
        companies = group[group.node_type.isin(["company", "bank", "external_company"])]
        top = companies.sort_values(["market_cap_cr", "node_id"], ascending=[False, True], na_position="last")
        sectors = companies.sector.fillna("").str.strip()
        populated = sectors[sectors.ne("")]
        known_caps = companies.market_cap_cr.dropna()
        rows.append({"community_id": int(community_id), "community_name": top.iloc[0]["name"] if not top.empty else "Connector cluster", "member_count": len(group), "company_count": len(companies), "director_count": int(group.node_type.eq("director").sum()), "connector_count": int(group.node_type.isin(["audit_firm", "promoter_group"]).sum()), "total_market_cap_cr": float(known_caps.sum()) if not known_caps.empty else None, "dominant_sector": populated.mode().iloc[0] if not populated.empty else "Not classified", "algorithm": "networkx_louvain_unweighted_seed_42", "market_cap_known_count": len(known_caps), "market_cap_missing_count": len(companies) - len(known_caps)})
    pd.DataFrame(rows).to_parquet(output / "communities.parquet", index=False)
    mapping.to_parquet(output / "node_communities.parquet", index=False)
    return mapping


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).resolve().parent.parent / "public/data")
    args = parser.parse_args()
    generate_communities(pd.read_parquet(args.output_dir / "nodes.parquet"), pd.read_parquet(args.output_dir / "edges.parquet"), args.output_dir)
