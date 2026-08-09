#!/usr/bin/env python3
"""
Generate fundamentals.parquet — company-level size measures for the
"Size by" graph control (market cap already lives in nodes.parquet;
this adds employees, revenue, book value, and total debt).

Values are order-of-magnitude approximations for FY2024 sourced from
public knowledge (annual reports / investor presentations) — they are
illustrative, not live financial data, consistent with the rest of
this project's synthetic-but-realistic dataset. "Book value" means
shareholders' net worth (not book value per share); "total debt" means
gross borrowings (for banks/NBFCs this is borrowings, separate from
customer deposits).

Run from the data-pipeline/ directory:
  python generate_fundamentals.py
"""
import os
from pathlib import Path

import pandas as pd

# Ticker (without .NS) -> (employees, revenue_cr, book_value_cr, total_debt_cr)
FUNDAMENTALS: dict[str, tuple[int, float, float, float]] = {
    "ABB":         (10_000,   11_000,   5_500,     50),
    "ABCAPITAL":   (25_000,   30_000,   16_000,   120_000),
    "ABFRL":       (30_000,   13_000,   3_000,     5_000),
    "ABSL":        (2_000,    2_200,    3_000,     0),
    "ADANIENSOL":  (5_000,    14_000,   25_000,    45_000),
    "ADANIENT":    (15_000,   100_000,  45_000,    55_000),
    "ADANIGREEN":  (2_500,    9_000,    20_000,    65_000),
    "ADANIPORTS":  (13_000,   27_000,   65_000,    50_000),
    "ADANIPOWER":  (6_000,    50_000,   45_000,    40_000),
    "AMBUJACEM":   (6_000,    32_000,   45_000,    2_000),
    "APOLLOHOSP":  (75_000,   19_000,   8_500,     3_500),
    "ASIANPAINT":  (8_000,    35_000,   13_000,    1_500),
    "ATGL":        (800,      5_500,    5_500,     1_000),
    "AXISBANK":    (104_000,  120_000,  150_000,   130_000),
    "BAJAJ-AUTO":  (10_000,   47_000,   24_000,    500),
    "BAJAJFINSV":  (15_000,   100_000,  90_000,    40_000),
    "BAJAJHLDNG":  (50,       4_000,    90_000,    0),
    "BAJFINANCE":  (60_000,   55_000,   70_000,    330_000),
    "BANDHANBNK":  (75_000,   20_000,   22_000,    20_000),
    "BHARTIARTL":  (22_000,   150_000,  65_000,    200_000),
    "BRITANNIA":   (2_500,    17_000,   4_000,     1_000),
    "CHOLAFIN":    (40_000,   18_000,   19_000,    140_000),
    "CIPLA":       (24_000,   26_000,   24_000,    300),
    "COALINDIA":   (230_000,  140_000,  35_000,    2_000),
    "DIVISLAB":    (16_000,   8_200,    11_000,    0),
    "DIXON":       (8_000,    17_000,   2_000,     200),
    "DLF":         (700,      6_700,    35_000,    3_000),
    "DRREDDY":     (24_000,   27_000,   26_000,    600),
    "EICHERMOT":   (5_000,    17_000,   13_500,    100),
    "FEDERALBNK":  (15_000,   22_000,   20_000,    25_000),
    "GRASIM":      (50_000,   130_000,  80_000,    35_000),
    "HCLTECH":     (220_000,  110_000,  52_000,    5_000),
    "HDFC":        (3_000,    65_000,   140_000,   600_000),
    "HDFCAMC":     (1_400,    2_700,    5_500,     0),
    "HDFCBANK":    (210_000,  280_000,  330_000,   250_000),
    "HDFCLIFE":    (20_000,   90_000,   11_000,    500),
    "HEROMOTOCO":  (9_000,    38_000,   13_000,    500),
    "HINDALCO":    (22_000,   225_000,  75_000,    60_000),
    "HINDUNILVR":  (21_000,   61_000,   13_000,    500),
    "ICICIBANK":   (140_000,  200_000,  220_000,   120_000),
    "INDHOTEL":    (24_000,   7_500,    10_000,    1_500),
    "INDUSINDBK":  (45_000,   50_000,   50_000,    45_000),
    "INFY":        (317_000,  155_000,  90_000,    0),
    "IRCTC":       (2_000,    4_300,    2_500,     0),
    "ITC":         (25_000,   70_000,   70_000,    200),
    "JIOFINANCE":  (1_500,    1_800,    120_000,   5_000),
    "KOTAKBANK":   (110_000,  65_000,   100_000,   50_000),
    "LICHSGFIN":   (2_500,    22_000,   24_000,    270_000),
    "LT":          (55_000,   230_000,  80_000,    100_000),
    "LTIM":        (84_000,   33_000,   15_000,    500),
    "M&M":         (40_000,   130_000,  65_000,    40_000),
    "MARICO":      (1_700,    9_800,    4_000,     500),
    "MARUTI":      (17_000,   140_000,  60_000,    1_000),
    "MUTHOOTFIN":  (28_000,   13_000,   22_000,    70_000),
    "NDTV":        (700,      450,      200,       50),
    "NESTLEIND":   (8_500,    20_000,   3_000,     200),
    "NETWORK18":   (5_000,    7_000,    2_000,     1_500),
    "NTPC":        (15_000,   180_000,  140_000,   200_000),
    "NYKAA":       (3_500,    6_400,    2_500,     200),
    "ONGC":        (24_000,   640_000,  280_000,   110_000),
    "PAYTM":       (15_000,   10_000,   8_000,     1_000),
    "PIDILITIND":  (4_000,    13_000,   9_000,     200),
    "POWERGRID":   (9_000,    47_000,   90_000,    140_000),
    "RELIANCE":    (350_000,  900_000,  700_000,   300_000),
    "SBICARD":     (10_000,   16_000,   10_000,    35_000),
    "SBIN":        (235_000,  480_000,  340_000,   500_000),
    "SHREECEM":    (6_000,    19_000,   20_000,    2_500),
    "SHRIRAMFIN":  (75_000,   38_000,   45_000,    180_000),
    "SIEMENS":     (12_000,   20_000,   11_000,    100),
    "SUNPHARMA":   (40_000,   48_000,   55_000,    2_000),
    "TATACOMM":    (9_000,    18_000,   2_500,     8_000),
    "TATACONSUM":  (4_500,    15_000,   18_000,    3_000),
    "TATAMOTORS":  (85_000,   440_000,  75_000,    65_000),
    "TATAPOWER":   (5_000,    62_000,   25_000,    50_000),
    "TATASTEEL":   (65_000,   220_000,  90_000,    85_000),
    "TCS":         (600_000,  245_000,  85_000,    200),
    "TECHM":       (145_000,  53_000,   20_000,    1_000),
    "TITAN":       (10_000,   47_000,   10_000,    3_000),
    "TRENT":       (18_000,   13_000,   4_500,     1_000),
    "TVNEWS18":    (3_000,    2_000,    800,       200),
    "ULTRACEMCO":  (24_000,   70_000,   55_000,    20_000),
    "VOLTAS":      (2_000,    10_000,   4_000,     200),
    "WIPRO":       (230_000,  90_000,   65_000,    10_000),
    "YESBANK":     (25_000,   30_000,   35_000,    40_000),
    "ZOMATO":      (5_000,    12_000,   15_000,    200),
}

OUTPUT_COLUMNS = ["node_id", "employees", "revenue_cr", "book_value_cr", "total_debt_cr"]


def generate_fundamentals(output_dir: str) -> pd.DataFrame:
    rows = [
        {
            "node_id": f"{ticker}.NS",
            "employees": employees,
            "revenue_cr": float(revenue_cr),
            "book_value_cr": float(book_value_cr),
            "total_debt_cr": float(total_debt_cr),
        }
        for ticker, (employees, revenue_cr, book_value_cr, total_debt_cr) in FUNDAMENTALS.items()
    ]
    df = pd.DataFrame(rows, columns=OUTPUT_COLUMNS)
    dest = Path(output_dir) / "fundamentals.parquet"
    df.to_parquet(dest, index=False)
    print(f"Fundamentals: {len(df)} tickers -> {dest}")
    return df


if __name__ == "__main__":
    OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "..", "public", "data")
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    generate_fundamentals(OUTPUT_DIR)
