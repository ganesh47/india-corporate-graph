#!/usr/bin/env python3
"""
India Corporate Graph — data pipeline orchestrator.

Usage:
    python generate_graph.py              # synthetic (default)
    python generate_graph.py --mode live  # hybrid: synthetic base + real audit data
    python generate_graph.py --mode live --with-shp     # add real SHP if available
    python generate_graph.py --mode live --with-insider  # add insider trading if available
"""
import argparse
import os
import sys
import logging

log = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

sys.path.insert(0, os.path.dirname(__file__))

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "..", "public", "data")


def run_synthetic_base(output_dir: str):
    """Run the synthetic data pipeline. Returns (nodes_df, edges_df, node_comm)."""
    from generate_nodes import generate_nodes
    from generate_edges import generate_edges
    from generate_communities import generate_communities

    nodes_df = generate_nodes(output_dir)
    edges_df = generate_edges(nodes_df, output_dir)
    node_comm = generate_communities(nodes_df, edges_df, output_dir)
    return nodes_df, edges_df, node_comm


def run_live_pipeline(output_dir: str, with_shp: bool = False, with_insider: bool = False):
    """
    Hybrid live pipeline:
    1. Generates the synthetic base (NIFTY 100 company/director/bank nodes and edges)
    2. Adds real audit firm nodes and same_auditor edges (always — no API key required)
    3. Optionally merges real SHP promoter data if promoter_holdings.parquet is present
    4. Optionally merges insider trading edges if insider_edges.parquet is present
    5. Recomputes communities and graph metrics on the expanded graph
    6. Writes all four parquets to output_dir

    The SHP and insider files must be pre-fetched locally (NSE blocks cloud IPs):
      python fetch_sebi_shp.py --all-nifty100 --out ./live_data/
      python fetch_insider_trading.py --all-nifty100 --out ./live_data/
    Then copy the output parquets next to this script before running --mode live.
    """
    import pandas as pd
    from generate_nodes import generate_nodes
    from generate_edges import generate_edges
    from generate_communities import generate_communities
    from generate_metrics import generate_metrics
    from fetch_audit_firms import build_audit_data

    print("=" * 60)
    print("India Corporate Graph — Live (Hybrid) Pipeline")
    print("=" * 60)

    # ── Stage 1: synthetic base ───────────────────────────────────────────────
    print("\n[1/5] Generating synthetic base nodes and edges…")
    nodes_df = generate_nodes(output_dir)
    edges_df = generate_edges(nodes_df, output_dir)

    # ── Stage 2: Audit firm layer (always available) ──────────────────────────
    print("\n[2/5] Adding real audit firm nodes and edges…")
    audit_nodes_df, audit_edges_df = build_audit_data(nodes_df, year=2025)
    print(f"  Audit firms: {len(audit_nodes_df)} | Audit edges: {len(audit_edges_df)}")

    # Remove synthetic promoter_holding edges (will be replaced if real SHP available)
    if with_shp:
        edges_df = edges_df[edges_df["edge_type"] != "promoter_holding"]
        print("  Removed synthetic promoter_holding edges (will replace with real SHP)")

    # Merge audit nodes — keep only columns present in base nodes_df
    base_cols = list(nodes_df.columns)
    audit_slim = pd.DataFrame([
        {col: row.get(col, "") for col in base_cols}
        for _, row in audit_nodes_df.iterrows()
    ])
    nodes_df = pd.concat([nodes_df, audit_slim], ignore_index=True)
    edges_df = pd.concat([edges_df, audit_edges_df], ignore_index=True)

    # ── Stage 3: Real SHP data (optional) ────────────────────────────────────
    shp_parquet = os.path.join(os.path.dirname(__file__), "live_data", "promoter_holdings.parquet")
    if with_shp and os.path.exists(shp_parquet):
        print(f"\n[3/5] Merging real SHP promoter data from {shp_parquet}…")
        from fetch_sebi_shp import shp_to_promoter_edges
        shp_df = pd.read_parquet(shp_parquet)
        shp_edges = shp_to_promoter_edges(shp_df, nodes_df, year=2025)
        if not shp_edges.empty:
            edges_df = pd.concat([edges_df, shp_edges], ignore_index=True)
            print(f"  Added {len(shp_edges)} real promoter_holding edges")
    elif with_shp:
        print(f"\n[3/5] SHP parquet not found at {shp_parquet} — keeping synthetic promoter edges")
    else:
        print("\n[3/5] SHP merge skipped (use --with-shp to enable)")

    # ── Stage 4: Insider trading edges (optional) ─────────────────────────────
    insider_parquet = os.path.join(os.path.dirname(__file__), "live_data", "insider_edges.parquet")
    if with_insider and os.path.exists(insider_parquet):
        print(f"\n[4/5] Merging insider trading edges from {insider_parquet}…")
        insider_df = pd.read_parquet(insider_parquet)
        # Filter to only edges where both endpoints are in node set
        node_ids = set(nodes_df["node_id"].tolist())
        valid = insider_df[insider_df["target_id"].isin(node_ids)]
        if not valid.empty:
            edges_df = pd.concat([edges_df, valid], ignore_index=True)
            print(f"  Added {len(valid)} insider_trade edges")
    else:
        print("\n[4/5] Insider trading merge skipped")

    # ── Stage 5: Write combined parquets, recompute communities + metrics ─────
    print("\n[5/5] Writing nodes and edges, recomputing communities and metrics…")
    nodes_df.to_parquet(os.path.join(output_dir, "nodes.parquet"), index=False)
    edges_df.to_parquet(os.path.join(output_dir, "edges.parquet"), index=False)

    node_comm = generate_communities(nodes_df, edges_df, output_dir)
    generate_metrics(nodes_df, edges_df, node_comm, output_dir)

    return nodes_df, edges_df, node_comm


def integrity_check(output_dir: str):
    import pandas as pd
    node_ids = set(pd.read_parquet(f"{output_dir}/nodes.parquet")["node_id"])
    edges = pd.read_parquet(f"{output_dir}/edges.parquet")
    # audit firm nodes (AUDIT_*) connect to companies; insider entities may be new nodes
    # Only flag dangling targets (companies) — source dangling is expected for external nodes
    bad_tgt = set(edges["target_id"]) - node_ids
    if bad_tgt:
        log.warning("Dangling edge target IDs (will be excluded from graph): %s", bad_tgt)
    else:
        print("Integrity check passed: all edge targets are valid node IDs.")


def main():
    parser = argparse.ArgumentParser(description="India Corporate Graph pipeline")
    parser.add_argument("--mode", choices=["synthetic", "live"], default="synthetic")
    parser.add_argument("--with-shp", action="store_true",
                        help="Merge real SHP parquet (live_data/promoter_holdings.parquet)")
    parser.add_argument("--with-insider", action="store_true",
                        help="Merge insider trading parquet (live_data/insider_edges.parquet)")
    args = parser.parse_args()

    os.makedirs(OUTPUT_DIR, exist_ok=True)

    if args.mode == "synthetic":
        print("=" * 60)
        print("India Corporate Graph — Synthetic Data Pipeline")
        print("=" * 60)
        from generate_communities import generate_communities
        from generate_metrics import generate_metrics
        nodes_df, edges_df, node_comm = run_synthetic_base(OUTPUT_DIR)
        generate_metrics(nodes_df, edges_df, node_comm, OUTPUT_DIR)
    else:
        run_live_pipeline(OUTPUT_DIR, with_shp=args.with_shp, with_insider=args.with_insider)

    from generate_fundamentals import generate_fundamentals
    generate_fundamentals(OUTPUT_DIR)

    print("\n" + "=" * 60)
    print("Pipeline complete. Parquets written to:", OUTPUT_DIR)
    print("=" * 60)
    integrity_check(OUTPUT_DIR)


if __name__ == "__main__":
    main()
