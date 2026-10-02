"""Build the pinned reviewed universe before applying sourced enrichment.

The historical seed list is retained only for explicitly out-of-scope legacy
nodes. Seed prices and group/sector labels never become published target facts.
Missing financial values remain null; reviewed classification metadata is kept.
"""
import json
from pathlib import Path

import pandas as pd

RESEARCH_DIR = Path(__file__).resolve().parent / "research"
DEFAULT_UNIVERSE = RESEARCH_DIR / "directors_reviewed.json"
DEFAULT_CLASSIFICATIONS = RESEARCH_DIR / "company_enrichment.json"

# ── Business groups ───────────────────────────────────────────────────────────

GROUPS = {
    "Tata": {
        "companies": [
            ("TCS.NS", "Tata Consultancy Services", "IT", 1_450_000, "NSE"),
            ("TMPV.NS", "Tata Motors Passenger Vehicles", "Automobile", 280_000, "NSE"),
            ("TATASTEEL.NS", "Tata Steel", "Metals & Mining", 190_000, "NSE"),
            ("TATAPOWER.NS", "Tata Power", "Power", 130_000, "NSE"),
            ("TATACONSUM.NS", "Tata Consumer Products", "FMCG", 90_000, "NSE"),
            ("TRENT.NS", "Trent", "Retail", 200_000, "NSE"),
            ("TITAN.NS", "Titan Company", "Consumer Durables", 340_000, "NSE"),
            ("VOLTAS.NS", "Voltas", "Capital Goods", 45_000, "NSE"),
            ("INDHOTEL.NS", "Indian Hotels (IHCL)", "Hotels", 80_000, "NSE"),
            ("TATACOMM.NS", "Tata Communications", "Telecom", 55_000, "NSE"),
        ],
    },
    "Reliance": {
        "companies": [
            ("RELIANCE.NS", "Reliance Industries", "Oil & Gas", 2_000_000, "NSE"),
            ("JIOFIN.NS", "Jio Financial Services", "Financial Services", 160_000, "NSE"),
            ("NETWORK18.NS", "Network18 Media", "Media", 12_000, "NSE"),
            # TV18 Broadcast merged into Network18 Media (effective 2023) — no longer a
            # separately listed entity, so it is not carried as its own node.
        ],
    },
    "Adani": {
        "companies": [
            ("ADANIENT.NS", "Adani Enterprises", "Infrastructure", 360_000, "NSE"),
            ("ADANIPORTS.NS", "Adani Ports & SEZ", "Infrastructure", 320_000, "NSE"),
            ("ADANIGREEN.NS", "Adani Green Energy", "Power", 210_000, "NSE"),
            ("ADANIPOWER.NS", "Adani Power", "Power", 240_000, "NSE"),
            ("ATGL.NS", "Adani Total Gas", "Gas", 120_000, "NSE"),
            ("NDTV.NS", "NDTV", "Media", 7_000, "NSE"),
            ("ADANIENSOL.NS", "Adani Energy Solutions", "Power", 80_000, "NSE"),
        ],
    },
    "Aditya Birla": {
        "companies": [
            ("GRASIM.NS", "Grasim Industries", "Diversified", 180_000, "NSE"),
            ("ULTRACEMCO.NS", "UltraTech Cement", "Cement", 380_000, "NSE"),
            ("HINDALCO.NS", "Hindalco Industries", "Metals & Mining", 145_000, "NSE"),
            ("ABFRL.NS", "ABFRL (Aditya Birla Fashion)", "Retail", 25_000, "NSE"),
            ("ABCAPITAL.NS", "Aditya Birla Capital", "Financial Services", 50_000, "NSE"),
            ("ABSLAMC.NS", "Aditya Birla Sun Life AMC", "Financial Services", 28_000, "NSE"),
        ],
    },
    "Bajaj": {
        "companies": [
            ("BAJAJ-AUTO.NS", "Bajaj Auto", "Automobile", 320_000, "NSE"),
            ("BAJAJFINSV.NS", "Bajaj Finserv", "Financial Services", 350_000, "NSE"),
            ("BAJFINANCE.NS", "Bajaj Finance", "Financial Services", 480_000, "NSE"),
            ("BAJAJHLDNG.NS", "Bajaj Holdings", "Diversified", 90_000, "NSE"),
        ],
    },
    "HDFC": {
        "companies": [
            ("HDFCBANK.NS", "HDFC Bank", "Banking", 1_200_000, "NSE"),
            # HDFC Ltd merged into HDFC Bank (effective July 2023) — no longer a
            # separately listed entity, so it is not carried as its own node.
            ("HDFCLIFE.NS", "HDFC Life Insurance", "Insurance", 145_000, "NSE"),
            ("HDFCAMC.NS", "HDFC AMC", "Financial Services", 95_000, "NSE"),
        ],
    },
    "Independent": {
        "companies": [
            ("INFY.NS", "Infosys", "IT", 720_000, "NSE"),
            ("WIPRO.NS", "Wipro", "IT", 290_000, "NSE"),
            ("HCLTECH.NS", "HCL Technologies", "IT", 440_000, "NSE"),
            ("TECHM.NS", "Tech Mahindra", "IT", 155_000, "NSE"),
            ("LTM.NS", "LTM Limited (formerly LTIMindtree)", "IT", 160_000, "NSE"),
            ("ICICIBANK.NS", "ICICI Bank", "Banking", 940_000, "NSE"),
            ("SBIN.NS", "State Bank of India", "Banking", 750_000, "NSE"),
            ("AXISBANK.NS", "Axis Bank", "Banking", 390_000, "NSE"),
            ("KOTAKBANK.NS", "Kotak Mahindra Bank", "Banking", 420_000, "NSE"),
            ("INDUSINDBK.NS", "IndusInd Bank", "Banking", 60_000, "NSE"),
            ("YESBANK.NS", "Yes Bank", "Banking", 55_000, "NSE"),
            ("BANDHANBNK.NS", "Bandhan Bank", "Banking", 38_000, "NSE"),
            ("FEDERALBNK.NS", "Federal Bank", "Banking", 42_000, "NSE"),
            ("SUNPHARMA.NS", "Sun Pharmaceutical", "Pharma", 410_000, "NSE"),
            ("DRREDDY.NS", "Dr Reddy's Laboratories", "Pharma", 145_000, "NSE"),
            ("CIPLA.NS", "Cipla", "Pharma", 130_000, "NSE"),
            ("DIVISLAB.NS", "Divi's Laboratories", "Pharma", 125_000, "NSE"),
            ("APOLLOHOSP.NS", "Apollo Hospitals", "Healthcare", 110_000, "NSE"),
            ("ITC.NS", "ITC", "FMCG", 550_000, "NSE"),
            ("HINDUNILVR.NS", "Hindustan Unilever", "FMCG", 540_000, "NSE"),
            ("NESTLEIND.NS", "Nestle India", "FMCG", 225_000, "NSE"),
            ("BRITANNIA.NS", "Britannia Industries", "FMCG", 100_000, "NSE"),
            ("MARICO.NS", "Marico", "FMCG", 85_000, "NSE"),
            ("MARUTI.NS", "Maruti Suzuki", "Automobile", 400_000, "NSE"),
            ("M&M.NS", "Mahindra & Mahindra", "Automobile", 420_000, "NSE"),
            ("HEROMOTOCO.NS", "Hero MotoCorp", "Automobile", 100_000, "NSE"),
            ("EICHERMOT.NS", "Eicher Motors", "Automobile", 145_000, "NSE"),
            ("ONGC.NS", "ONGC", "Oil & Gas", 320_000, "NSE"),
            ("COALINDIA.NS", "Coal India", "Metals & Mining", 270_000, "NSE"),
            ("NTPC.NS", "NTPC", "Power", 370_000, "NSE"),
            ("POWERGRID.NS", "Power Grid Corp", "Power", 280_000, "NSE"),
            ("BHARTIARTL.NS", "Bharti Airtel", "Telecom", 980_000, "NSE"),
            ("DLF.NS", "DLF", "Real Estate", 190_000, "NSE"),
            ("LT.NS", "Larsen & Toubro", "Capital Goods", 490_000, "NSE"),
            ("SIEMENS.NS", "Siemens India", "Capital Goods", 130_000, "NSE"),
            ("ABB.NS", "ABB India", "Capital Goods", 105_000, "NSE"),
            ("ASIANPAINT.NS", "Asian Paints", "Consumer Durables", 240_000, "NSE"),
            ("PIDILITIND.NS", "Pidilite Industries", "Chemicals", 135_000, "NSE"),
            ("SHREECEM.NS", "Shree Cement", "Cement", 110_000, "NSE"),
            ("AMBUJACEM.NS", "Ambuja Cements", "Cement", 145_000, "NSE"),
            ("SBICARD.NS", "SBI Cards", "Financial Services", 70_000, "NSE"),
            ("CHOLAFIN.NS", "Cholamandalam Investment", "Financial Services", 95_000, "NSE"),
            ("MUTHOOTFIN.NS", "Muthoot Finance", "Financial Services", 78_000, "NSE"),
            ("SHRIRAMFIN.NS", "Shriram Finance", "Financial Services", 90_000, "NSE"),
            ("LICHSGFIN.NS", "LIC Housing Finance", "Financial Services", 35_000, "NSE"),
            ("IRCTC.NS", "IRCTC", "Infrastructure", 72_000, "NSE"),
            ("ETERNAL.NS", "Eternal (formerly Zomato)", "Consumer Services", 240_000, "NSE"),
            ("NYKAA.NS", "Nykaa (FSN)", "Consumer Services", 40_000, "NSE"),
            ("PAYTM.NS", "Paytm (One97 Comm)", "Financial Services", 22_000, "NSE"),
            ("DIXON.NS", "Dixon Technologies", "Consumer Durables", 65_000, "NSE"),
        ],
    },
}

# Real, disclosed promoter entities for the family-controlled groups — only
# groups with a single identifiable controlling promoter get one. "HDFC" has
# no controlling promoter (HDFC Bank is widely held; its subsidiaries are
# already captured via real subsidiary edges), and "Independent" mixes
# founder-led, PSU, and widely-held companies with no shared promoter entity,
# so neither gets a promoter_group node.
PROMOTER_GROUPS = {
    "Tata": ("PROMO_TATA", "Tata Sons (Promoter Group)"),
    "Reliance": ("PROMO_RELIANCE", "Ambani Family (Promoter Group)"),
    "Adani": ("PROMO_ADANI", "Adani Family (Promoter Group)"),
    "Aditya Birla": ("PROMO_BIRLA", "Birla Family (Promoter Group)"),
    "Bajaj": ("PROMO_BAJAJ", "Bajaj Family (Promoter Group)"),
}

# Standalone bank nodes (to be used as lending source nodes)
BANKS = [
    ("HDFCBANK.NS", "HDFC Bank"),   # already in HDFC group; double-listed intentionally for lending edges
    ("ICICIBANK.NS", "ICICI Bank"),
    ("SBIN.NS", "State Bank of India"),
    ("AXISBANK.NS", "Axis Bank"),
    ("KOTAKBANK.NS", "Kotak Mahindra Bank"),
]

SECTOR_MAP = {
    "IT": "Information Technology",
    "Automobile": "Automobile",
    "Metals & Mining": "Metals & Mining",
    "Power": "Power & Utilities",
    "FMCG": "FMCG",
    "Retail": "Consumer Discretionary",
    "Consumer Durables": "Consumer Durables",
    "Capital Goods": "Capital Goods",
    "Hotels": "Consumer Services",
    "Telecom": "Telecom",
    "Oil & Gas": "Oil & Gas",
    "Financial Services": "Financial Services",
    "Banking": "Banking",
    "Pharma": "Healthcare & Pharma",
    "Healthcare": "Healthcare & Pharma",
    "Cement": "Cement",
    "Infrastructure": "Infrastructure",
    "Chemicals": "Chemicals",
    "Real Estate": "Real Estate",
    "Consumer Services": "Consumer Services",
    "Gas": "Oil & Gas",
    "Insurance": "Financial Services",
    "Media": "Media & Entertainment",
    "Diversified": "Diversified",
}


def build_seed_nodes() -> pd.DataFrame:
    rows = []

    for group_name, data in GROUPS.items():
        for ticker, name, sector, mcap, exchange in data["companies"]:
            rows.append({
                "node_id": ticker,
                "node_type": "bank" if sector == "Banking" else "company",
                "name": name,
                "sector": SECTOR_MAP.get(sector, sector),
                "market_cap_cr": float(mcap),
                "exchange": exchange,
                "listing_status": "listed" if mcap > 0 else "unlisted",
                "group_name": group_name,
                "description": f"{name} — {group_name} group, {sector} sector",
            })
        if group_name in PROMOTER_GROUPS:
            promo_id, promo_name = PROMOTER_GROUPS[group_name]
            rows.append({
                "node_id": promo_id,
                "node_type": "promoter_group",
                "name": promo_name,
                "sector": "",
                "market_cap_cr": 0.0,
                "exchange": "",
                "listing_status": "promoter",
                "group_name": group_name,
                "description": f"Controlling promoter entity of the {group_name} group",
            })

    return pd.DataFrame(rows).drop_duplicates(subset=["node_id"])


def build_nodes(universe_path: str | Path = DEFAULT_UNIVERSE,
                classification_path: str | Path = DEFAULT_CLASSIFICATIONS) -> pd.DataFrame:
    """The reviewed crosswalk defines eligibility before any enrichment runs.

    Seed companies outside the pinned target remain explicitly outside scope.
    Seed market caps and classifications are never promoted to sourced facts.
    """
    bundle = json.loads(Path(universe_path).read_text(encoding="utf-8"))
    companies = [row for row in bundle["company_universe"] if row.get("in_nifty100")]
    if len(companies) != 100 or len({row["company_key"] for row in companies}) != 100:
        raise ValueError("Expected exactly 100 unique companies in the pinned reviewed universe")
    classifications = {}
    path = Path(classification_path)
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        classifications = {row["company_key"]: row for row in data.get("companies", [])}
    seed = build_seed_nodes()
    target_ids = {row["node_id"] for row in companies}
    rows = []
    bank_symbols = {"AXISBANK", "BANKBARODA", "CANBK", "HDFCBANK", "ICICIBANK",
                    "KOTAKBANK", "PNB", "SBIN", "UNIONBANK"}
    for company in companies:
        facts = classifications.get(company["company_key"], {})
        sector = facts.get("sector") if facts.get("sector_status") == "verified" else None
        group = facts.get("group_name") if facts.get("group_status") == "verified" else None
        rows.append({
            "node_id": company["node_id"], "company_key": company["company_key"],
            "node_type": "bank" if company["nse_symbol"] in bank_symbols else "company",
            "name": company.get("display_name") or company["legal_name"],
            "sector": sector or "", "group_name": group or "", "market_cap_cr": None,
            "exchange": "NSE", "listing_status": "listed", "in_nifty100": True,
            "description": "Company in the pinned 9 August 2026 NIFTY 100 universe",
            "classification_metadata_json": json.dumps(facts, sort_keys=True, ensure_ascii=False),
        })
    for item in seed.to_dict("records"):
        if item["node_id"] in target_ids:
            continue
        item.update(in_nifty100=False, company_key="", market_cap_cr=None,
                    classification_metadata_json=json.dumps({"status": "legacy_unreviewed"}))
        if item["node_type"] in {"company", "bank"}:
            item.update(sector="", group_name="", description="Legacy company outside the pinned target")
        rows.append(item)
    return pd.DataFrame(rows).sort_values("node_id", kind="stable").reset_index(drop=True)


def generate_nodes(output_dir: str | Path = "../public/data") -> pd.DataFrame:
    df = build_nodes()
    Path(output_dir).mkdir(parents=True, exist_ok=True)
    out = f"{output_dir}/nodes.parquet"
    df.to_parquet(out, index=False)
    print(f"nodes.parquet: {len(df)} rows → {out}")
    return df


if __name__ == "__main__":
    generate_nodes()
