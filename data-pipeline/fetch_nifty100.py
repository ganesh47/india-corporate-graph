#!/usr/bin/env python3
"""
Fetch the current NIFTY 100 constituent list from NSE.
Returns a DataFrame with: symbol, company_name, sector, isin, series.

NSE publishes this as a direct CSV at:
  https://niftyindices.com/IndexConstituent/ind_nifty100list.csv

No API key required. Falls back to a hardcoded list if the download fails.
"""
import io
import logging
import requests
import pandas as pd

log = logging.getLogger(__name__)

NIFTY100_CSV_URL = "https://niftyindices.com/IndexConstituent/ind_nifty100list.csv"

# Fallback hardcoded list of 100 NIFTY 100 symbols (as of 2026-Q1).
# Used only if the live download fails.
NIFTY100_FALLBACK = [
    "RELIANCE", "TCS", "HDFCBANK", "ICICIBANK", "INFY", "HINDUNILVR",
    "ITC", "SBIN", "BHARTIARTL", "BAJFINANCE", "WIPRO", "MARUTI",
    "ADANIENT", "ADANIPORTS", "ADANIGREEN", "ADANIPOWER", "ADANITRANS",
    "LTIM", "LT", "KOTAKBANK", "ASIANPAINT", "AXISBANK", "POWERGRID",
    "NTPC", "ONGC", "COALINDIA", "TITAN", "ULTRACEMCO", "SUNPHARMA",
    "BAJAJFINSV", "TATAMOTORS", "TATASTEEL", "TECHM", "JSWSTEEL",
    "HCLTECH", "NESTLEIND", "DRREDDY", "CIPLA", "GRASIM", "BRITANNIA",
    "DIVISLAB", "BPCL", "SHREECEM", "M&M", "EICHERMOT", "VEDL",
    "TATACONSUM", "SIEMENS", "PIDILITIND", "HDFCLIFE", "SBILIFE",
    "DMART", "BAJAJ-AUTO", "HINDPETRO", "TATACOMM", "APOLLOHOSP",
    "INDUSINDBK", "BANKBARODA", "CANBK", "PNBHOUSING", "BOSCHLTD",
    "DABUR", "COLPAL", "MARICO", "GODREJCP", "BERGEPAINT", "HAVELLS",
    "AMBUJACEM", "ACC", "INDIGO", "MUTHOOTFIN", "LICHSGFIN",
    "ICICIPRULI", "ICICIGI", "HDFCAMC", "SBICARD", "CHOLAFIN",
    "TATAPOWER", "TORNTPHARM", "LUPIN", "AUROPHARMA", "ALKEM",
    "ZYDUSLIFE", "MCDOWELL-N", "UBL", "OBEROIRLTY", "DLF", "GODREJPROP",
    "PRESTIGE", "PAGEIND", "WHIRLPOOL", "VOLTAS", "BLUEDART", "TRENT",
    "ZOMATO", "NYKAA", "PAYTM", "POLICYBZR",
]


def fetch_nifty100() -> pd.DataFrame:
    """Download NIFTY 100 index constituent list from NSE."""
    try:
        resp = requests.get(NIFTY100_CSV_URL, timeout=15, headers={
            "User-Agent": "Mozilla/5.0 (compatible; India-Corporate-Graph research script)"
        })
        resp.raise_for_status()
        df = pd.read_csv(io.StringIO(resp.text))
        # NSE CSV columns: Company Name, Industry, Symbol, Series, ISIN Code
        df.columns = [c.strip().lower().replace(" ", "_") for c in df.columns]
        symbol_col = next((c for c in df.columns if "symbol" in c), None)
        name_col = next((c for c in df.columns if "company" in c or "name" in c), None)
        sector_col = next((c for c in df.columns if "industry" in c or "sector" in c), None)
        isin_col = next((c for c in df.columns if "isin" in c), None)
        out = pd.DataFrame()
        out["symbol"] = df[symbol_col].str.strip() if symbol_col else df.iloc[:, 2].str.strip()
        out["company_name"] = df[name_col].str.strip() if name_col else df.iloc[:, 0].str.strip()
        out["sector"] = df[sector_col].str.strip() if sector_col else "Unknown"
        out["isin"] = df[isin_col].str.strip() if isin_col else ""
        log.info("Fetched %d NIFTY 100 constituents from NSE", len(out))
        return out
    except Exception as exc:
        log.warning("NIFTY 100 live fetch failed (%s); using fallback list.", exc)
        return pd.DataFrame({
            "symbol": NIFTY100_FALLBACK,
            "company_name": NIFTY100_FALLBACK,
            "sector": "Unknown",
            "isin": "",
        })


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    df = fetch_nifty100()
    print(df.to_string(index=False))
    print(f"\nTotal: {len(df)} companies")
