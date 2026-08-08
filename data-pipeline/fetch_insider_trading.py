#!/usr/bin/env python3
"""
Fetch insider trading (PIT/SAST) disclosures from NSE.

Data source: NSE unofficial API (free, no key required, run locally).
  - /api/corporates-pit  — SEBI PIT disclosures (promoter/insider transactions)
  - /api/corporates-sast — SEBI SAST disclosures (open offer / >2% acquisition)

IMPORTANT: NSE blocks cloud/datacenter IPs. Run on a local/residential machine.

What this gives us for the graph:
  - Director → Company edges with transaction type (buy/sell) and date
  - Promoter entity names and actual % holdings at transaction date
  - Cross-group transactions revealing corporate relationships

Output:
    insider_trades.parquet — raw trade records
    insider_edges.parquet — edges: insider_entity → company (type: insider_trade)
"""
import logging
import time
import json
import argparse
import requests
import pandas as pd
from pathlib import Path

log = logging.getLogger(__name__)

NSE_BASE = "https://www.nseindia.com"
RATE_SLEEP = 0.4


def _warm_session() -> requests.Session:
    session = requests.Session()
    session.headers.update({
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) "
            "Chrome/120.0.0.0 Safari/537.36"
        ),
        "Accept": "application/json, text/plain, */*",
        "Referer": "https://www.nseindia.com/",
    })
    session.get(NSE_BASE, timeout=15)
    time.sleep(RATE_SLEEP)
    return session


def fetch_pit_disclosures(
    symbol: str,
    session: requests.Session,
    from_date: str = "01-04-2022",
    to_date: str = "31-03-2025",
) -> list[dict]:
    """Fetch SEBI PIT disclosures for a single NSE symbol."""
    params = {
        "symbol": symbol,
        "from_date": from_date,
        "to_date": to_date,
        "category": "all",
        "type": "company",
    }
    try:
        resp = session.get(f"{NSE_BASE}/api/corporates-pit", params=params, timeout=20)
        resp.raise_for_status()
        data = resp.json()
        # Response: {"data": [{acqName, noOfSecAcq, noOfSecSal, acqMode, befAcqSharesNo,
        #                       befAcqSharesPer, afterAcqSharesNo, afterAcqSharesPer,
        #                       intimDt, symbol, company, secType}]}
        return data.get("data", [])
    except Exception as exc:
        log.warning("%s PIT error: %s", symbol, exc)
        return []


def fetch_sast_disclosures(
    symbol: str,
    session: requests.Session,
    from_date: str = "01-04-2022",
    to_date: str = "31-03-2025",
) -> list[dict]:
    """Fetch SEBI SAST (open offer / 2%+ acquisition) disclosures."""
    params = {
        "symbol": symbol,
        "from_date": from_date,
        "to_date": to_date,
        "type": "company",
    }
    try:
        resp = session.get(f"{NSE_BASE}/api/corporates-sast", params=params, timeout=20)
        resp.raise_for_status()
        data = resp.json()
        return data.get("data", [])
    except Exception as exc:
        log.warning("%s SAST error: %s", symbol, exc)
        return []


def disclosures_to_edges(records: list[dict], edge_type: str = "insider_trade") -> list[dict]:
    """Convert PIT/SAST records to graph edges."""
    edges = []
    for rec in records:
        acquirer = rec.get("acqName", "").strip()
        company = rec.get("symbol", "").strip()
        if not acquirer or not company:
            continue
        bought = float(rec.get("noOfSecAcq") or 0)
        sold = float(rec.get("noOfSecSal") or 0)
        net = bought - sold
        after_pct = float(rec.get("afterAcqSharesPer") or 0)
        edges.append({
            "source_id": f"INSIDER_{acquirer[:40].upper().replace(' ', '_')}",
            "target_id": company,
            "edge_type": edge_type,
            "weight": abs(net),
            "year": int(rec.get("intimDt", "01-01-2024")[-4:]) if rec.get("intimDt") else 2024,
            "metadata_json": json.dumps({
                "acquirer_name": acquirer,
                "bought_units": bought,
                "sold_units": sold,
                "after_holding_pct": after_pct,
                "date": rec.get("intimDt", ""),
                "mode": rec.get("acqMode", ""),
                "data_source": "NSE_PIT",
            }),
        })
    return edges


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Fetch NSE insider trading disclosures")
    parser.add_argument("--symbols", default="TCS,HDFCBANK,RELIANCE,ADANIENT",
                        help="Comma-separated NSE symbols")
    parser.add_argument("--all-nifty100", action="store_true")
    parser.add_argument("--from-date", default="01-04-2022")
    parser.add_argument("--to-date", default="31-03-2025")
    parser.add_argument("--out", default="./insider_output")
    args = parser.parse_args()

    Path(args.out).mkdir(parents=True, exist_ok=True)

    if args.all_nifty100:
        import sys, os; sys.path.insert(0, os.path.dirname(__file__))
        from fetch_nifty100 import fetch_nifty100
        symbols = fetch_nifty100()["symbol"].tolist()
    else:
        symbols = [s.strip() for s in args.symbols.split(",")]

    log.info("Warming NSE session…")
    session = _warm_session()

    all_records = []
    all_edges = []

    for sym in symbols:
        log.info("Fetching PIT for %s", sym)
        pit = fetch_pit_disclosures(sym, session, args.from_date, args.to_date)
        for r in pit:
            r["_symbol"] = sym
        all_records.extend(pit)
        all_edges.extend(disclosures_to_edges(pit, "insider_trade"))
        time.sleep(RATE_SLEEP)

        log.info("Fetching SAST for %s", sym)
        sast = fetch_sast_disclosures(sym, session, args.from_date, args.to_date)
        for r in sast:
            r["_symbol"] = sym
        all_records.extend(sast)
        all_edges.extend(disclosures_to_edges(sast, "insider_trade"))
        time.sleep(RATE_SLEEP)

    if all_records:
        raw_df = pd.DataFrame(all_records)
        raw_path = f"{args.out}/insider_trades.parquet"
        raw_df.to_parquet(raw_path, index=False)
        log.info("Wrote %s (%d records)", raw_path, len(raw_df))

    if all_edges:
        edges_df = pd.DataFrame(all_edges)
        edge_path = f"{args.out}/insider_edges.parquet"
        edges_df.to_parquet(edge_path, index=False)
        log.info("Wrote %s (%d edges)", edge_path, len(edges_df))
    else:
        log.warning("No insider trading edges produced. Check if running on residential IP.")


if __name__ == "__main__":
    main()
