#!/usr/bin/env python3
"""
Real FY2025 (year ended March 31, 2025) bank-level aggregates: gross
advances, gross NPA %, net NPA %. Sourced from each bank's own FY2025
results/annual report — see source_url per row. This replaces the earlier
fabricated bank-to-specific-company lending amounts, which have no
achievable public source at that granularity (banks disclose aggregate
loan books, not counterparty-level exposure).

Run from the data-pipeline/ directory:
  python generate_bank_aggregates.py
"""
from pathlib import Path

import pandas as pd

DATA_DIR = Path(__file__).parent.parent / "public" / "data"

# node_id, advances_cr, gross_npa_pct, net_npa_pct, source_url
BANK_AGGREGATES = [
    ("SBIN.NS", 4221000.0, 1.82, 0.47,
     "https://sbi.bank.in/corporate/SBIAR2425/chairmans-message.html"),
    ("HDFCBANK.NS", 2643500.0, 1.33, 0.43,
     "https://www.hdfcbank.com/content/bbp/repositories/723fb80a-2dde-42a3-9793-7ae1be57c87f/?path=/Footer/About+Us/About+Investor+Relations/pdf/2024/march/Press-Release-March-2025.pdf"),
    ("ICICIBANK.NS", 1341766.0, 1.67, 0.39,
     "https://www.icicibank.com/about-us/news-room/2025/performance-review-quarter-ended-march-31-2025"),
    ("AXISBANK.NS", 1040811.0, 1.28, 0.33,
     "https://www.axisbank.com/docs/default-source/quarterly-results/press-release-q4fy25.pdf"),
    ("KOTAKBANK.NS", 444316.0, 1.42, 0.31,
     "https://www.kotak.com/content/dam/Kotak/investor-relation/Financial-Result/QuarterlyReport/FY-2025/q4/PressRelease/Q4FY25-Press-Release.pdf"),
    ("INDUSINDBK.NS", 345019.0, 3.13, 0.95,
     "https://www.indusind.com/content/dam/indusind-corporate/investor-resource/latest-annual-report/annual_report_2024-25.pdf"),
]


def generate_bank_aggregates(output_dir: str | Path = DATA_DIR) -> pd.DataFrame:
    df = pd.DataFrame(
        BANK_AGGREGATES,
        columns=["node_id", "advances_cr", "gross_npa_pct", "net_npa_pct", "source_url"],
    )
    df["as_of"] = "FY2025 (year ended 31 Mar 2025)"
    out = Path(output_dir) / "bank_aggregates.parquet"
    df.to_parquet(out, index=False)
    print(f"bank_aggregates.parquet: {len(df)} banks -> {out}")
    return df


if __name__ == "__main__":
    generate_bank_aggregates()
