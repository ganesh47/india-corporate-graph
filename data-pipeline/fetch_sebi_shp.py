#!/usr/bin/env python3
"""
Fetch real promoter shareholding pattern data from NSE using the nse library.

Library: pip install nse  (BennyThadikaran/NseIndiaApi v3.x)
Source:  NSE quarterly SHP filings (SEBI LODR requirement)

IMPORTANT: NSE blocks cloud/datacenter IPs. Run this script on a local machine
with a residential or ISP IP. GitHub Actions will fail — commit the output parquet.

Usage:
    python fetch_sebi_shp.py --symbols TCS,HDFCBANK,RELIANCE --out /path/to/output/
    python fetch_sebi_shp.py --all-nifty100 --out /path/to/output/

Output:
    promoter_holdings.parquet — one row per (symbol, quarter) with promoter %
    promoter_entities.parquet — granular promoter name rows from XBRL (when available)
"""
import argparse
import json
import logging
import time
import os
import requests
import pandas as pd
from pathlib import Path

log = logging.getLogger(__name__)

RATE_LIMIT_SLEEP = 0.35  # seconds between NSE API calls (max ~3 req/s)


def _nse_session() -> requests.Session:
    """Create a warmed-up NSE session (required for unofficial NSE API)."""
    session = requests.Session()
    session.headers.update({
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/120.0.0.0 Safari/537.36"
        ),
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://www.nseindia.com/",
        "X-Requested-With": "XMLHttpRequest",
    })
    try:
        # Warm up: hit the NSE main page to set cookies
        session.get("https://www.nseindia.com", timeout=15)
        time.sleep(RATE_LIMIT_SLEEP)
    except Exception as exc:
        log.warning("NSE session warmup failed: %s", exc)
    return session


def fetch_shp_nse_lib(symbols: list[str], output_dir: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    """
    Fetch SHP using the `nse` library (BennyThadikaran).
    Each nse.shareholding(symbol) call returns a list of quarterly records:
      {date, pr_and_prgrp (promoter+promoter group %), public_val, xbrl URL}

    Returns (aggregate_df, entity_df).
    """
    try:
        from nse import NSE  # type: ignore
    except ImportError:
        log.error("nse library not installed. Run: pip install nse")
        return pd.DataFrame(), pd.DataFrame()

    nse = NSE(download_folder=os.path.join(output_dir, "_nse_cache"))
    aggregate_rows = []
    entity_rows = []

    for symbol in symbols:
        try:
            records = nse.shareholding(symbol)
            if not records:
                log.warning("%s: no SHP data returned", symbol)
                continue
            for rec in records:
                quarter = str(rec.get("date", ""))
                promoter_pct = float(rec.get("pr_and_prgrp", 0) or 0)
                public_pct = float(rec.get("public_val", 0) or 0)
                aggregate_rows.append({
                    "symbol": symbol,
                    "quarter": quarter,
                    "promoter_pct": promoter_pct,
                    "public_pct": public_pct,
                    "xbrl_url": rec.get("xbrl", ""),
                })
            time.sleep(RATE_LIMIT_SLEEP)
        except Exception as exc:
            log.warning("%s: SHP fetch error: %s", symbol, exc)

    aggregate_df = pd.DataFrame(aggregate_rows)
    entity_df = pd.DataFrame(entity_rows)  # granular XBRL parsing is optional Phase 3

    return aggregate_df, entity_df


def shp_to_promoter_edges(
    aggregate_df: pd.DataFrame,
    nodes_df: pd.DataFrame,
    year: int = 2025,
) -> pd.DataFrame:
    """
    Convert SHP aggregate data into promoter_holding edges.
    Source: company node_id; target: synthetic promoter_group node.
    Weight: promoter_pct from latest quarter.
    """
    if aggregate_df.empty:
        return pd.DataFrame()

    latest = (
        aggregate_df
        .sort_values("quarter", ascending=False)
        .drop_duplicates("symbol")
        .reset_index(drop=True)
    )
    node_ids = set(nodes_df["node_id"].tolist())
    edges = []
    for _, row in latest.iterrows():
        sym = row["symbol"]
        if sym not in node_ids:
            continue
        # Promoter group node: use group_name from nodes_df to find or create
        node_row = nodes_df[nodes_df["node_id"] == sym]
        group = node_row.iloc[0]["group_name"] if len(node_row) else "Unknown"
        promoter_node_id = f"PROMO_{group.upper().replace(' ', '_')}"
        edges.append({
            "source_id": promoter_node_id,
            "target_id": sym,
            "edge_type": "promoter_holding",
            "weight": row["promoter_pct"],
            "year": year,
            "metadata_json": json.dumps({
                "promoter_pct": row["promoter_pct"],
                "public_pct": row["public_pct"],
                "quarter": row["quarter"],
                "data_source": "NSE_SHP_LIVE",
            }),
        })
    return pd.DataFrame(edges)


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Fetch NSE shareholding patterns")
    parser.add_argument("--symbols", default="TCS,HDFCBANK,RELIANCE",
                        help="Comma-separated NSE symbols (default: TCS,HDFCBANK,RELIANCE)")
    parser.add_argument("--all-nifty100", action="store_true",
                        help="Fetch for all NIFTY 100 companies (slower, needs residential IP)")
    parser.add_argument("--out", default="./shp_output",
                        help="Output directory for parquets")
    args = parser.parse_args()

    Path(args.out).mkdir(parents=True, exist_ok=True)

    if args.all_nifty100:
        from fetch_nifty100 import fetch_nifty100
        symbols = fetch_nifty100()["symbol"].tolist()
    else:
        symbols = [s.strip() for s in args.symbols.split(",")]

    log.info("Fetching SHP for %d symbols…", len(symbols))
    agg_df, ent_df = fetch_shp_nse_lib(symbols, args.out)

    if not agg_df.empty:
        out_path = os.path.join(args.out, "promoter_holdings.parquet")
        agg_df.to_parquet(out_path, index=False)
        log.info("Wrote %s (%d rows)", out_path, len(agg_df))
    else:
        log.warning("No aggregate SHP data fetched. Likely running on cloud/blocked IP.")

    if not ent_df.empty:
        ent_path = os.path.join(args.out, "promoter_entities.parquet")
        ent_df.to_parquet(ent_path, index=False)
        log.info("Wrote %s (%d rows)", ent_path, len(ent_df))


if __name__ == "__main__":
    main()
