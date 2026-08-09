"""Generate communities.parquet — Louvain community detection."""
import json
import pandas as pd
import networkx as nx

try:
    import community as community_louvain  # python-louvain
    HAS_LOUVAIN = True
except ImportError:
    HAS_LOUVAIN = False
    print("Warning: python-louvain not installed. Falling back to group_name-based communities.")


def generate_communities(
    nodes_df: pd.DataFrame,
    edges_df: pd.DataFrame,
    output_dir: str = "../public/data",
) -> pd.DataFrame:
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

    if HAS_LOUVAIN:
        print("Running Louvain community detection…")
        partition = community_louvain.best_partition(G, weight="weight", random_state=42)
    else:
        # Fallback: use group_name from nodes as community label
        group_ids = {}
        counter = 0
        for _, n in nodes_df.iterrows():
            g = n["group_name"] or "Unknown"
            if g not in group_ids:
                group_ids[g] = counter
                counter += 1
        partition = {n["node_id"]: group_ids.get(n["group_name"], 0) for _, n in nodes_df.iterrows()}

    # node_id → community_id mapping (for later join with metrics)
    node_comm = pd.DataFrame(list(partition.items()), columns=["node_id", "community_id"])

    # Group community stats
    merged = nodes_df.merge(node_comm, on="node_id", how="left")
    merged["community_id"] = merged["community_id"].fillna(-1).astype(int)

    def dominant_non_empty(values: pd.Series) -> str:
        populated = values.fillna("").astype(str).str.strip()
        populated = populated[populated.ne("")]
        mode = populated.mode()
        return mode.iloc[0] if not mode.empty else "Not classified"

    agg = (
        merged.groupby("community_id")
        .agg(
            member_count=("node_id", "count"),
            company_count=("node_type", lambda x: int(x.isin(["company", "bank", "external_company"]).sum())),
            director_count=("node_type", lambda x: int(x.eq("director").sum())),
            connector_count=("node_type", lambda x: int(x.isin(["promoter_group", "audit_firm"]).sum())),
            total_market_cap_cr=("market_cap_cr", "sum"),
            dominant_sector=("sector", dominant_non_empty),
        )
        .reset_index()
    )

    # Name communities by the highest-market-cap company in each
    top_per_comm = (
        merged[merged["node_type"].isin(["company", "bank"])]
        .sort_values("market_cap_cr", ascending=False)
        .groupby("community_id")
        .first()
        .reset_index()[["community_id", "name"]]
    )
    agg = agg.merge(top_per_comm, on="community_id", how="left")
    agg = agg.rename(columns={"name": "community_name"})
    agg["community_name"] = agg["community_name"].fillna("Connector cluster")
    agg["algorithm"] = "louvain" if HAS_LOUVAIN else "group_name"

    # Save node→community mapping separately for metrics join
    comm_out = f"{output_dir}/communities.parquet"
    agg[[
        "community_id", "community_name", "member_count", "company_count",
        "director_count", "connector_count", "total_market_cap_cr",
        "dominant_sector", "algorithm",
    ]].to_parquet(
        comm_out, index=False
    )
    print(f"communities.parquet: {len(agg)} communities → {comm_out}")

    return node_comm


if __name__ == "__main__":
    nodes_df = pd.read_parquet("../public/data/nodes.parquet")
    edges_df = pd.read_parquet("../public/data/edges.parquet")
    generate_communities(nodes_df, edges_df)
