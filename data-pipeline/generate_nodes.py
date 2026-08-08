"""Generate nodes.parquet — synthetic NIFTY 100 companies + directors + banks."""
import random
import pandas as pd

random.seed(42)

# ── Business groups ───────────────────────────────────────────────────────────

GROUPS = {
    "Tata": {
        "companies": [
            ("TCS.NS", "Tata Consultancy Services", "IT", 1_450_000, "NSE"),
            ("TATAMOTORS.NS", "Tata Motors", "Automobile", 280_000, "NSE"),
            ("TATASTEEL.NS", "Tata Steel", "Metals & Mining", 190_000, "NSE"),
            ("TATAPOWER.NS", "Tata Power", "Power", 130_000, "NSE"),
            ("TATACONSUM.NS", "Tata Consumer Products", "FMCG", 90_000, "NSE"),
            ("TRENT.NS", "Trent", "Retail", 200_000, "NSE"),
            ("TITAN.NS", "Titan Company", "Consumer Durables", 340_000, "NSE"),
            ("VOLTAS.NS", "Voltas", "Capital Goods", 45_000, "NSE"),
            ("INDHOTEL.NS", "Indian Hotels (IHCL)", "Hotels", 80_000, "NSE"),
            ("TATACOMM.NS", "Tata Communications", "Telecom", 55_000, "NSE"),
        ],
        "directors": [
            ("DIN_TATA_001", "N Chandrasekaran", "Director"),
            ("DIN_TATA_002", "Bhaskar Bhat", "Director"),
            ("DIN_TATA_003", "Aarthi Subramanian", "Director"),
        ],
    },
    "Reliance": {
        "companies": [
            ("RELIANCE.NS", "Reliance Industries", "Oil & Gas", 2_000_000, "NSE"),
            ("JIOFINANCE.NS", "Jio Financial Services", "Financial Services", 160_000, "NSE"),
            ("NETWORK18.NS", "Network18 Media", "Media", 12_000, "NSE"),
            ("TVNEWS18.NS", "TV18 Broadcast", "Media", 8_000, "NSE"),
        ],
        "directors": [
            ("DIN_RIL_001", "Mukesh D Ambani", "Director"),
            ("DIN_RIL_002", "Nikhil R Meswani", "Director"),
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
        "directors": [
            ("DIN_ADANI_001", "Gautam S Adani", "Director"),
            ("DIN_ADANI_002", "Rajesh S Adani", "Director"),
            ("DIN_ADANI_003", "Jugeshinder Singh", "Director"),
        ],
    },
    "Aditya Birla": {
        "companies": [
            ("GRASIM.NS", "Grasim Industries", "Diversified", 180_000, "NSE"),
            ("ULTRACEMCO.NS", "UltraTech Cement", "Cement", 380_000, "NSE"),
            ("HINDALCO.NS", "Hindalco Industries", "Metals & Mining", 145_000, "NSE"),
            ("ABFRL.NS", "ABFRL (Aditya Birla Fashion)", "Retail", 25_000, "NSE"),
            ("ABCAPITAL.NS", "Aditya Birla Capital", "Financial Services", 50_000, "NSE"),
            ("ABSL.NS", "Aditya Birla Sun Life AMC", "Financial Services", 28_000, "NSE"),
        ],
        "directors": [
            ("DIN_BIRLA_001", "Kumar Mangalam Birla", "Director"),
            ("DIN_BIRLA_002", "Sulaiman Lalljee", "Director"),
        ],
    },
    "Bajaj": {
        "companies": [
            ("BAJAJ-AUTO.NS", "Bajaj Auto", "Automobile", 320_000, "NSE"),
            ("BAJAJFINSV.NS", "Bajaj Finserv", "Financial Services", 350_000, "NSE"),
            ("BAJFINANCE.NS", "Bajaj Finance", "Financial Services", 480_000, "NSE"),
            ("BAJAJHLDNG.NS", "Bajaj Holdings", "Diversified", 90_000, "NSE"),
        ],
        "directors": [
            ("DIN_BAJAJ_001", "Sanjiv Bajaj", "Director"),
            ("DIN_BAJAJ_002", "Rajiv Bajaj", "Director"),
        ],
    },
    "HDFC": {
        "companies": [
            ("HDFCBANK.NS", "HDFC Bank", "Banking", 1_200_000, "NSE"),
            ("HDFC.NS", "HDFC Ltd (merged)", "Financial Services", 0, "NSE"),
            ("HDFCLIFE.NS", "HDFC Life Insurance", "Insurance", 145_000, "NSE"),
            ("HDFCAMC.NS", "HDFC AMC", "Financial Services", 95_000, "NSE"),
        ],
        "directors": [
            ("DIN_HDFC_001", "Atanu Chakraborty", "Director"),
        ],
    },
    "Independent": {
        "companies": [
            ("INFY.NS", "Infosys", "IT", 720_000, "NSE"),
            ("WIPRO.NS", "Wipro", "IT", 290_000, "NSE"),
            ("HCLTECH.NS", "HCL Technologies", "IT", 440_000, "NSE"),
            ("TECHM.NS", "Tech Mahindra", "IT", 155_000, "NSE"),
            ("LTIM.NS", "LTIMindtree", "IT", 160_000, "NSE"),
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
            ("ZOMATO.NS", "Zomato", "Consumer Services", 240_000, "NSE"),
            ("NYKAA.NS", "Nykaa (FSN)", "Consumer Services", 40_000, "NSE"),
            ("PAYTM.NS", "Paytm (One97 Comm)", "Financial Services", 22_000, "NSE"),
            ("DIXON.NS", "Dixon Technologies", "Consumer Durables", 65_000, "NSE"),
        ],
        "directors": [
            ("DIN_IND_001", "Salil Parekh", "Director"),
            ("DIN_IND_002", "Thierry Delaporte", "Director"),
            ("DIN_IND_003", "C P Gurnani", "Director"),
            ("DIN_IND_004", "Sandeep Bakhshi", "Director"),
            ("DIN_IND_005", "Dinesh Kumar Khara", "Director"),
            ("DIN_IND_006", "Uday Kotak", "Director"),
            ("DIN_IND_007", "Suresh Kumar Ganapathy", "Director"),
            ("DIN_IND_008", "Dilnoza Ishankulova", "Director"),
            ("DIN_IND_009", "Nithya Easwaran", "Director"),
            ("DIN_IND_010", "Renu Sud Karnad", "Director"),
        ],
    },
}

# Shared independent directors (sit on multiple group boards — the interlocks)
CROSS_GROUP_DIRECTORS = [
    ("DIN_CROSS_001", "Deepak Parekh", "Independent Director"),
    ("DIN_CROSS_002", "Usha Sangwan", "Independent Director"),
    ("DIN_CROSS_003", "Rajnish Kumar", "Independent Director"),
    ("DIN_CROSS_004", "T V Mohandas Pai", "Independent Director"),
    ("DIN_CROSS_005", "Ashish Guha", "Independent Director"),
    ("DIN_CROSS_006", "Soundara Kumar", "Independent Director"),
    ("DIN_CROSS_007", "Rama Bijapurkar", "Independent Director"),
    ("DIN_CROSS_008", "Nirupama Rao", "Independent Director"),
]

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


def build_nodes() -> pd.DataFrame:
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
        for din, name, role in data["directors"]:
            rows.append({
                "node_id": din,
                "node_type": "director",
                "name": name,
                "sector": "",
                "market_cap_cr": 0.0,
                "exchange": "",
                "listing_status": "person",
                "group_name": group_name,
                "description": f"{role} associated with {group_name} group companies",
            })

    for din, name, role in CROSS_GROUP_DIRECTORS:
        rows.append({
            "node_id": din,
            "node_type": "director",
            "name": name,
            "sector": "",
            "market_cap_cr": 0.0,
            "exchange": "",
            "listing_status": "person",
            "group_name": "Independent",
            "description": f"{role} — serves on boards across multiple groups",
        })

    return pd.DataFrame(rows).drop_duplicates(subset=["node_id"])


def generate_nodes(output_dir: str = "../public/data") -> pd.DataFrame:
    df = build_nodes()
    out = f"{output_dir}/nodes.parquet"
    df.to_parquet(out, index=False)
    print(f"nodes.parquet: {len(df)} rows → {out}")
    return df


if __name__ == "__main__":
    generate_nodes()
