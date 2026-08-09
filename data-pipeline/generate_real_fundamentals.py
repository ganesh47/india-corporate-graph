#!/usr/bin/env python3
"""
Fetch real company fundamentals from Yahoo Finance for every company/bank
node: market cap, employees, revenue, total debt, book value (net worth),
website domain, and aggregate promoter/insider holding %.

This is a live, sourced dataset — not an estimate. Fields Yahoo Finance
doesn't report for a given company are left absent rather than guessed.
Run from the data-pipeline/ directory (requires `pip install yfinance`
and internet access):

  python generate_real_fundamentals.py

Updates in place:
  ../public/data/nodes.parquet        (market_cap_cr)
  ../public/data/edges.parquet        (adds promoter_holding edges)
  ../public/data/fundamentals.parquet (employees, revenue_cr, book_value_cr, total_debt_cr)
  logo_domains.json                   (real website domain per ticker, for fetch_logos.py)
"""
import json
import time
from pathlib import Path

import pandas as pd
import yfinance as yf

CR = 1e7  # 1 crore = 10,000,000
DATA_DIR = Path(__file__).parent.parent / "public" / "data"


def get_usd_inr_rate() -> float:
    """Live USD/INR rate — a couple of Indian ADR-linked tickers (e.g. Infosys,
    HCL Tech) report fundamentals in USD via Yahoo even on their .NS listing,
    while their market cap is quoted in INR. Needs a real conversion, not a
    hardcoded one, since the rate drifts."""
    rate = yf.Ticker("INR=X").info.get("regularMarketPrice")
    if not rate:
        raise RuntimeError("Could not fetch live USD/INR rate")
    return rate


def fetch_one(ticker: str, usd_inr: float) -> dict:
    t = yf.Ticker(ticker)
    info = t.info or {}
    # Market cap is always quoted in `currency` (INR for .NS tickers).
    # Revenue/debt follow `financialCurrency`, which for a handful of
    # ADR-linked names (Infosys, HCL Tech) is USD even though the stock
    # trades in INR — convert those explicitly rather than mixing units.
    fx = usd_inr if info.get("financialCurrency") == "USD" else 1.0

    out = {
        "market_cap_cr": info.get("marketCap"),
        "employees": info.get("fullTimeEmployees"),
        "revenue_cr": info.get("totalRevenue"),
        "total_debt_cr": info.get("totalDebt"),
        "held_percent_insiders": info.get("heldPercentInsiders"),
        "website": info.get("website"),
        "book_value_cr": None,
    }
    if out["market_cap_cr"] is not None:
        out["market_cap_cr"] = out["market_cap_cr"] / CR
    for cr_key in ("revenue_cr", "total_debt_cr"):
        if out[cr_key] is not None:
            out[cr_key] = out[cr_key] * fx / CR

    # Book value via bookValue-per-share * sharesOutstanding — both fields are
    # consistently reported in display currency regardless of
    # financialCurrency, unlike the raw balance-sheet statement (which showed
    # scale bugs for at least one ticker in this dataset). No fx multiplier.
    bvps = info.get("bookValue")
    shares = info.get("sharesOutstanding")
    if bvps is not None and shares is not None:
        out["book_value_cr"] = bvps * shares / CR

    return out


def main() -> None:
    nodes_df = pd.read_parquet(DATA_DIR / "nodes.parquet")
    edges_df = pd.read_parquet(DATA_DIR / "edges.parquet")

    usd_inr = get_usd_inr_rate()
    print(f"Live USD/INR rate: {usd_inr}")

    company_rows = nodes_df[nodes_df["node_type"].isin(["company", "bank"])]

    fundamentals_rows = []
    domains: dict[str, str] = {}
    promoter_pct: dict[str, float] = {}
    market_caps: dict[str, float] = {}

    for _, row in company_rows.iterrows():
        ticker = row["node_id"]
        try:
            data = fetch_one(ticker, usd_inr)
        except Exception as e:
            print(f"  {ticker}: FAILED ({e})")
            continue

        if data["market_cap_cr"] is not None:
            market_caps[ticker] = data["market_cap_cr"]
        if data["website"]:
            domain = data["website"].replace("https://", "").replace("http://", "").rstrip("/")
            domains[ticker.replace(".NS", "")] = domain
        if data["held_percent_insiders"] is not None:
            promoter_pct[ticker] = data["held_percent_insiders"] * 100

        fundamentals_rows.append({
            "node_id": ticker,
            "employees": data["employees"],
            "revenue_cr": data["revenue_cr"],
            "book_value_cr": data["book_value_cr"],
            "total_debt_cr": data["total_debt_cr"],
        })
        print(f"  {ticker}: OK (mcap={data['market_cap_cr']}, emp={data['employees']}, "
              f"rev={data['revenue_cr']}, debt={data['total_debt_cr']}, bv={data['book_value_cr']}, "
              f"insiders%={data['held_percent_insiders']})")
        time.sleep(0.3)

    # Update market cap on nodes.parquet with real values
    nodes_df["market_cap_cr"] = nodes_df.apply(
        lambda r: market_caps.get(r["node_id"], r["market_cap_cr"]), axis=1
    )
    nodes_df.to_parquet(DATA_DIR / "nodes.parquet", index=False)

    # Write fundamentals.parquet
    fundamentals_df = pd.DataFrame(fundamentals_rows)
    fundamentals_df.to_parquet(DATA_DIR / "fundamentals.parquet", index=False)
    print(f"\nfundamentals.parquet: {len(fundamentals_df)} rows")

    # Build real promoter_holding edges: promoter_group node -> each company
    # in its group, weighted by that company's real aggregate insider %.
    promo_map = {  # group_name -> promoter node_id
        row["group_name"]: row["node_id"]
        for _, row in nodes_df[nodes_df["node_type"] == "promoter_group"].iterrows()
    }
    promoter_edges = []
    for _, row in company_rows.iterrows():
        ticker = row["node_id"]
        group = row["group_name"]
        if group not in promo_map or ticker not in promoter_pct:
            continue
        pct = promoter_pct[ticker]
        if pct <= 0:
            continue
        for yr in [2025]:
            promoter_edges.append({
                "edge_id": f"promo_{promo_map[group]}_{ticker}_{yr}",
                "source_id": promo_map[group],
                "target_id": ticker,
                "edge_type": "promoter_holding",
                "weight": round(pct, 2),
                "year": yr,
                "metadata_json": json.dumps({"instrument": "Promoter/Insider Holding % (Yahoo Finance)"}),
            })

    # Drop any previous promoter_holding edges before adding the real ones
    edges_df = edges_df[edges_df["edge_type"] != "promoter_holding"]
    edges_df = pd.concat([edges_df, pd.DataFrame(promoter_edges)], ignore_index=True)
    edges_df.to_parquet(DATA_DIR / "edges.parquet", index=False)
    print(f"edges.parquet: +{len(promoter_edges)} real promoter_holding edges, {len(edges_df)} total")

    # Write domain map for fetch_logos.py
    domains_path = Path(__file__).parent / "logo_domains.json"
    domains_path.write_text(json.dumps(domains, indent=2, sort_keys=True))
    print(f"logo_domains.json: {len(domains)} real domains -> {domains_path}")


if __name__ == "__main__":
    main()
