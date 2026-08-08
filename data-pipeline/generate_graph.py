#!/usr/bin/env python3
"""
India Corporate Graph — data pipeline orchestrator.

Usage:
    python generate_graph.py              # synthetic (default)
    python generate_graph.py --mode live  # Phase 2: real data (TBD)
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "..", "public", "data")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["synthetic", "live"], default="synthetic")
    args = parser.parse_args()

    os.makedirs(OUTPUT_DIR, exist_ok=True)

    if args.mode == "live":
        print("Live mode not yet implemented. Run in synthetic mode.")
        sys.exit(1)

    print("=" * 60)
    print("India Corporate Graph — Synthetic Data Pipeline")
    print("=" * 60)

    from generate_nodes import generate_nodes
    nodes_df = generate_nodes(OUTPUT_DIR)

    from generate_edges import generate_edges
    edges_df = generate_edges(nodes_df, OUTPUT_DIR)

    from generate_communities import generate_communities
    node_comm = generate_communities(nodes_df, edges_df, OUTPUT_DIR)

    from generate_metrics import generate_metrics
    generate_metrics(nodes_df, edges_df, node_comm, OUTPUT_DIR)

    print("=" * 60)
    print("Pipeline complete. Parquets written to:", OUTPUT_DIR)
    print("=" * 60)

    # Integrity check
    import pandas as pd
    node_ids = set(pd.read_parquet(f"{OUTPUT_DIR}/nodes.parquet")["node_id"])
    edges = pd.read_parquet(f"{OUTPUT_DIR}/edges.parquet")
    bad_src = set(edges["source_id"]) - node_ids
    bad_tgt = set(edges["target_id"]) - node_ids
    if bad_src or bad_tgt:
        print("WARNING: dangling edge source IDs:", bad_src)
        print("WARNING: dangling edge target IDs:", bad_tgt)
    else:
        print("Integrity check passed: all edge endpoints are valid node IDs.")


if __name__ == "__main__":
    main()
