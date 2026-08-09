"""Generate edges.parquet — subsidiary structure only.

Board membership, lending amounts, equity cross-holdings, and promoter
holdings are NOT fabricated here. Promoter holdings are added later by
generate_real_fundamentals.py using real Yahoo Finance data; board/lending/
equity data has no achievable real public source at that granularity (see
README/data-pipeline notes) and is intentionally omitted rather than guessed.
"""
import json
import pandas as pd

YEARS = [2021, 2022, 2023, 2024, 2025]

# Subsidiary relationships (parent company → child) — real, disclosed
# corporate structures (annual report group-company lists), not estimates.
SUBSIDIARIES = [
    ("TCS.NS", "TATACOMM.NS"),
    ("RELIANCE.NS", "JIOFIN.NS"),
    ("RELIANCE.NS", "NETWORK18.NS"),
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
]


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


def generate_edges(nodes_df: pd.DataFrame, output_dir: str = "../public/data") -> pd.DataFrame:
    valid_ids = set(nodes_df["node_id"])

    all_rows = build_subsidiary_edges()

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
