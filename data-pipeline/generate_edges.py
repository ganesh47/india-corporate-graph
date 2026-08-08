"""Generate edges.parquet — board_member, subsidiary, lending, equity_investment, promoter_holding."""
import random
import json
import pandas as pd
from generate_nodes import GROUPS, CROSS_GROUP_DIRECTORS

random.seed(42)

YEARS = [2021, 2022, 2023, 2024, 2025]

# Subsidiary relationships (parent company → child)
SUBSIDIARIES = [
    ("TCS.NS", "TATACOMM.NS"),
    ("RELIANCE.NS", "JIOFINANCE.NS"),
    ("RELIANCE.NS", "NETWORK18.NS"),
    ("NETWORK18.NS", "TVNEWS18.NS"),
    ("ADANIENT.NS", "ADANIGREEN.NS"),
    ("ADANIENT.NS", "ADANIPORTS.NS"),
    ("ADANIENT.NS", "ATGL.NS"),
    ("ADANIENT.NS", "ADANIENSOL.NS"),
    ("ADANIENT.NS", "NDTV.NS"),
    ("GRASIM.NS", "ULTRACEMCO.NS"),
    ("GRASIM.NS", "ABCAPITAL.NS"),
    ("GRASIM.NS", "ABFRL.NS"),
    ("BAJAJFINSV.NS", "BAJFINANCE.NS"),
    ("BAJAJHLDNG.NS", "BAJAJ-AUTO.NS"),
    ("HDFCBANK.NS", "HDFCLIFE.NS"),
    ("HDFCBANK.NS", "HDFCAMC.NS"),
    ("M&M.NS", "EICHERMOT.NS"),
    ("BHARTIARTL.NS", "JIOFINANCE.NS"),  # lending/equity cross — simplified
]

# Lending relationships: bank → corporate, weight = exposure in ₹ cr
# Based on approximate known lending patterns
LENDING_BASE = [
    ("SBIN.NS", "ADANIENT.NS", 85_000),
    ("SBIN.NS", "ADANIPORTS.NS", 45_000),
    ("SBIN.NS", "ADANIPOWER.NS", 50_000),
    ("SBIN.NS", "NTPC.NS", 60_000),
    ("SBIN.NS", "RELIANCE.NS", 55_000),
    ("SBIN.NS", "LT.NS", 40_000),
    ("SBIN.NS", "M&M.NS", 20_000),
    ("HDFCBANK.NS", "RELIANCE.NS", 80_000),
    ("HDFCBANK.NS", "INFYINFY.NS", 15_000),  # internal dummy — will be cleaned
    ("HDFCBANK.NS", "BAJFINANCE.NS", 30_000),
    ("HDFCBANK.NS", "LT.NS", 55_000),
    ("HDFCBANK.NS", "MARUTI.NS", 18_000),
    ("ICICIBANK.NS", "ADANIENT.NS", 35_000),
    ("ICICIBANK.NS", "RELIANCE.NS", 45_000),
    ("ICICIBANK.NS", "TATASTEEL.NS", 25_000),
    ("ICICIBANK.NS", "BHARTIARTL.NS", 30_000),
    ("ICICIBANK.NS", "NTPC.NS", 28_000),
    ("AXISBANK.NS", "ADANIPORTS.NS", 22_000),
    ("AXISBANK.NS", "TATAMOTORS.NS", 15_000),
    ("AXISBANK.NS", "TATAPOWER.NS", 18_000),
    ("KOTAKBANK.NS", "BAJFINANCE.NS", 12_000),
    ("KOTAKBANK.NS", "RELIANCE.NS", 20_000),
    ("INDUSINDBK.NS", "ADANIENT.NS", 8_000),
]

# Promoter holdings: promoter_group → company, weight = % holding
PROMOTER_HOLDINGS = [
    ("DIN_TATA_001", "TCS.NS", 72.3),
    ("DIN_TATA_001", "TATAMOTORS.NS", 46.4),
    ("DIN_TATA_001", "TATASTEEL.NS", 33.2),
    ("DIN_TATA_001", "TATACONSUM.NS", 34.5),
    ("DIN_TATA_001", "TITAN.NS", 52.9),
    ("DIN_RIL_001", "RELIANCE.NS", 50.3),
    ("DIN_RIL_001", "NETWORK18.NS", 78.6),
    ("DIN_RIL_001", "JIOFINANCE.NS", 47.1),
    ("DIN_ADANI_001", "ADANIENT.NS", 72.6),
    ("DIN_ADANI_001", "ADANIPORTS.NS", 65.8),
    ("DIN_ADANI_001", "ADANIGREEN.NS", 61.6),
    ("DIN_ADANI_001", "ADANIPOWER.NS", 74.9),
    ("DIN_BIRLA_001", "GRASIM.NS", 43.2),
    ("DIN_BIRLA_001", "ULTRACEMCO.NS", 60.8),
    ("DIN_BIRLA_001", "HINDALCO.NS", 35.0),
    ("DIN_BAJAJ_001", "BAJAJFINSV.NS", 55.9),
    ("DIN_BAJAJ_001", "BAJFINANCE.NS", 55.9),
    ("DIN_BAJAJ_002", "BAJAJ-AUTO.NS", 51.9),
    ("DIN_HDFC_001", "HDFCBANK.NS", 0.0),  # widely held
    ("DIN_IND_006", "KOTAKBANK.NS", 25.9),
]


def build_board_edges(nodes_df: pd.DataFrame) -> list[dict]:
    """Generate director → company board_member edges."""
    rows = []
    company_ids = set(nodes_df[nodes_df["node_type"].isin(["company", "bank"])]["node_id"])

    for group_name, data in GROUPS.items():
        company_tickers = [t for t, *_ in data["companies"] if t in company_ids]
        for din, _, _ in data["directors"]:
            # Each group director sits on 3–7 companies in their group
            n_boards = random.randint(3, min(7, len(company_tickers)))
            chosen = random.sample(company_tickers, n_boards)
            for yr in YEARS:
                for ticker in chosen:
                    rows.append({
                        "edge_id": f"bm_{din}_{ticker}_{yr}",
                        "source_id": din,
                        "target_id": ticker,
                        "edge_type": "board_member",
                        "weight": 1.0,
                        "year": yr,
                        "metadata_json": json.dumps({"role": "Executive Director"}),
                    })

    # Cross-group independent directors sit on 3–6 companies across different groups
    all_companies = list(company_ids)
    for din, _, _ in CROSS_GROUP_DIRECTORS:
        n_boards = random.randint(3, 6)
        chosen = random.sample(all_companies, n_boards)
        for yr in YEARS:
            for ticker in chosen:
                rows.append({
                    "edge_id": f"bm_{din}_{ticker}_{yr}",
                    "source_id": din,
                    "target_id": ticker,
                    "edge_type": "board_member",
                    "weight": 1.0,
                    "year": yr,
                    "metadata_json": json.dumps({"role": "Independent Director"}),
                })

    return rows


def build_subsidiary_edges() -> list[dict]:
    rows = []
    for yr in YEARS:
        for parent, child in SUBSIDIARIES:
            rows.append({
                "edge_id": f"sub_{parent}_{child}_{yr}",
                "source_id": parent,
                "target_id": child,
                "edge_type": "subsidiary",
                "weight": 100.0,
                "year": yr,
                "metadata_json": json.dumps({"relation": "subsidiary"}),
            })
    return rows


def build_lending_edges() -> list[dict]:
    rows = []
    for bank, corp, base_cr in LENDING_BASE:
        for yr in YEARS:
            # Slight year-on-year variation ±10%
            exposure = base_cr * random.uniform(0.9, 1.1)
            rows.append({
                "edge_id": f"lend_{bank}_{corp}_{yr}",
                "source_id": bank,
                "target_id": corp,
                "edge_type": "lending",
                "weight": round(exposure, 0),
                "year": yr,
                "metadata_json": json.dumps({"instrument": "Term Loan / Working Capital"}),
            })
    return rows


def build_equity_edges() -> list[dict]:
    """Equity investments: institutional cross-holdings."""
    rows = []
    equity_pairs = [
        ("LICHSGFIN.NS", "SBIN.NS", 8.5),
        ("SBIN.NS", "HDFCBANK.NS", 0.3),
        ("ICICIBANK.NS", "HDFCLIFE.NS", 12.4),
        ("BAJFINANCE.NS", "BAJAJFINSV.NS", 3.2),
        ("HDFCAMC.NS", "HDFCBANK.NS", 1.1),
        ("ABSL.NS", "HDFCBANK.NS", 2.3),
        ("ABSL.NS", "TCS.NS", 1.8),
        ("ABSL.NS", "RELIANCE.NS", 4.5),
        ("ABSL.NS", "BHARTIARTL.NS", 3.1),
    ]
    for src, tgt, pct in equity_pairs:
        for yr in YEARS:
            holding = pct * random.uniform(0.95, 1.05)
            rows.append({
                "edge_id": f"eq_{src}_{tgt}_{yr}",
                "source_id": src,
                "target_id": tgt,
                "edge_type": "equity_investment",
                "weight": round(holding, 2),
                "year": yr,
                "metadata_json": json.dumps({"instrument": "Equity Holding %"}),
            })
    return rows


def build_promoter_edges() -> list[dict]:
    rows = []
    for din, ticker, pct in PROMOTER_HOLDINGS:
        if pct == 0:
            continue
        for yr in YEARS:
            holding = pct * random.uniform(0.98, 1.02)
            rows.append({
                "edge_id": f"promo_{din}_{ticker}_{yr}",
                "source_id": din,
                "target_id": ticker,
                "edge_type": "promoter_holding",
                "weight": round(holding, 2),
                "year": yr,
                "metadata_json": json.dumps({"instrument": "Promoter Equity %"}),
            })
    return rows


def generate_edges(nodes_df: pd.DataFrame, output_dir: str = "../public/data") -> pd.DataFrame:
    valid_ids = set(nodes_df["node_id"])

    all_rows = (
        build_board_edges(nodes_df)
        + build_subsidiary_edges()
        + build_lending_edges()
        + build_equity_edges()
        + build_promoter_edges()
    )

    df = pd.DataFrame(all_rows)
    # Drop edges referencing invalid node IDs
    df = df[df["source_id"].isin(valid_ids) & df["target_id"].isin(valid_ids)]
    df = df.drop_duplicates(subset=["edge_id"])

    out = f"{output_dir}/edges.parquet"
    df.to_parquet(out, index=False)
    print(f"edges.parquet: {len(df)} rows → {out}")
    return df


if __name__ == "__main__":
    import sys, os
    sys.path.insert(0, os.path.dirname(__file__))
    nodes_df = pd.read_parquet("../public/data/nodes.parquet")
    generate_edges(nodes_df)
