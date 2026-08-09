#!/usr/bin/env python3
"""
India Corporate Graph — data pipeline orchestrator.

Builds the graph entirely from real, sourced data:
  1. generate_nodes.py            — real NIFTY 100 tickers/sectors/groups
  2. generate_edges.py            — real subsidiary structures only
  3. fetch_audit_firms.py         — real, disclosed auditor assignments only
                                     (no random fill for unconfirmed companies)
  4. generate_real_fundamentals.py — live Yahoo Finance data: market cap,
                                     employees, revenue, debt, book value,
                                     and real promoter/insider holding %
                                     edges. Requires internet access.
  5. generate_bank_aggregates.py  — hardcoded real FY2025 bank advances/NPA
                                     figures (see file for per-bank sources)
  6. publish_directors.py        — deterministic reviewed director datasets,
                                     board graph rows, and board-only metrics
  7. generate_communities.py + generate_metrics.py — recomputed on the
                                     resulting real edge set

Board membership is published from checked-in, manually reviewed research;
this orchestrator never scrapes exchange sites. Bank-to-specific-company
lending amounts remain unavailable in public structured form.

Usage:
    python generate_graph.py
    python generate_graph.py --with-shp     # merge live_data/promoter_holdings.parquet if present
"""
import argparse
import os
import sys
import logging
from pathlib import Path

log = logging.getLogger(__name__)
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")

sys.path.insert(0, os.path.dirname(__file__))

OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "..", "public", "data")
LIVE_DATA_DIR = os.path.join(os.path.dirname(__file__), "live_data")


def integrity_check(output_dir: str):
    import pandas as pd
    node_ids = set(pd.read_parquet(f"{output_dir}/nodes.parquet")["node_id"])
    edges = pd.read_parquet(f"{output_dir}/edges.parquet")
    bad_tgt = set(edges["target_id"]) - node_ids
    if bad_tgt:
        log.warning("Dangling edge target IDs (will be excluded from graph): %s", bad_tgt)
    else:
        print("Integrity check passed: all edge targets are valid node IDs.")


def main():
    parser = argparse.ArgumentParser(description="India Corporate Graph pipeline (real data only)")
    parser.add_argument("--with-shp", action="store_true",
                        help="Merge real SHP parquet (live_data/promoter_holdings.parquet) if present, "
                             "overriding the Yahoo-Finance-derived promoter edges with per-category SEBI data")
    args = parser.parse_args()

    os.makedirs(OUTPUT_DIR, exist_ok=True)

    import pandas as pd
    from generate_nodes import generate_nodes
    from generate_edges import generate_edges
    from fetch_audit_firms import build_audit_data
    from generate_real_fundamentals import main as fetch_real_fundamentals
    from generate_bank_aggregates import generate_bank_aggregates
    from generate_communities import generate_communities
    from generate_metrics import generate_metrics

    print("=" * 60)
    print("India Corporate Graph — Real Data Pipeline")
    print("=" * 60)

    print("\n[1/7] Generating nodes (real tickers/sectors/groups) and subsidiary edges…")
    nodes_df = generate_nodes(OUTPUT_DIR)
    edges_df = generate_edges(nodes_df, OUTPUT_DIR)

    print("\n[2/7] Adding real, disclosed audit firm assignments…")
    audit_nodes_df, audit_edges_df = build_audit_data(nodes_df, year=2025)
    base_cols = list(nodes_df.columns)
    audit_slim = pd.DataFrame([
        {col: row.get(col, "") for col in base_cols} for _, row in audit_nodes_df.iterrows()
    ])
    nodes_df = pd.concat([nodes_df, audit_slim], ignore_index=True)
    edges_df = pd.concat([edges_df, audit_edges_df], ignore_index=True)
    nodes_df.to_parquet(f"{OUTPUT_DIR}/nodes.parquet", index=False)
    edges_df.to_parquet(f"{OUTPUT_DIR}/edges.parquet", index=False)
    print(f"  Audit firms: {len(audit_nodes_df)} | same_auditor edges: {len(audit_edges_df)}")

    print("\n[3/7] Fetching live fundamentals + real promoter holdings from Yahoo Finance…")
    fetch_real_fundamentals()  # updates nodes.parquet market cap, writes fundamentals.parquet + promoter edges

    shp_parquet = os.path.join(LIVE_DATA_DIR, "promoter_holdings.parquet")
    if args.with_shp and os.path.exists(shp_parquet):
        print(f"\n  Overriding with real SEBI SHP data from {shp_parquet}…")
        from fetch_sebi_shp import shp_to_promoter_edges
        nodes_df = pd.read_parquet(f"{OUTPUT_DIR}/nodes.parquet")
        edges_df = pd.read_parquet(f"{OUTPUT_DIR}/edges.parquet")
        shp_df = pd.read_parquet(shp_parquet)
        shp_edges = shp_to_promoter_edges(shp_df, nodes_df, year=2025)
        if not shp_edges.empty:
            edges_df = edges_df[edges_df["edge_type"] != "promoter_holding"]
            edges_df = pd.concat([edges_df, shp_edges], ignore_index=True)
            edges_df.to_parquet(f"{OUTPUT_DIR}/edges.parquet", index=False)
            print(f"  Replaced with {len(shp_edges)} real SEBI SHP promoter_holding edges")
    elif args.with_shp:
        print(f"  --with-shp passed but {shp_parquet} not found — keeping Yahoo Finance promoter edges")

    print("\n[4/7] Writing real bank FY2025 advances/NPA aggregates…")
    generate_bank_aggregates(OUTPUT_DIR)

    print("\n[5/7] Publishing reviewed director data and deriving board graph rows…")
    from publish_directors import DEFAULT_INPUT, publish as publish_directors
    publish_directors(output_dir=Path(OUTPUT_DIR), require_complete=DEFAULT_INPUT.exists())

    print("\n[6/7] Recomputing communities and graph metrics on the real edge set…")
    nodes_df = pd.read_parquet(f"{OUTPUT_DIR}/nodes.parquet")
    edges_df = pd.read_parquet(f"{OUTPUT_DIR}/edges.parquet")
    node_comm = generate_communities(nodes_df, edges_df, OUTPUT_DIR)
    generate_metrics(nodes_df, edges_df, node_comm, OUTPUT_DIR)

    print("\n[7/7] Run fetch_logos.py separately to refresh logos from logo_domains.json.")

    print("\n" + "=" * 60)
    print("Pipeline complete. Parquets written to:", OUTPUT_DIR)
    print("=" * 60)
    integrity_check(OUTPUT_DIR)


if __name__ == "__main__":
    main()
