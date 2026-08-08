#!/usr/bin/env python3
"""
Fetch MCA director data for NIFTY 100 companies.

Two-stage pipeline:
  Stage 1 (Free): data.gov.in "MCA Company Master Data" bulk CSV
    - CIN, company name, status, state, authorized capital, paid-up capital
    - No director data in bulk CSV — only company-level metadata
    - API resource UUID: 21f0ea6f-9b8e-4ea4-b2fb-97ea49f3b1ba (as of 2025)

  Stage 2 (Paid/limited): Sandbox.co.in MCA Director API
    - POST /mca/director/master-data/search with DIN
    - Returns: company_data[]: {cin, company_name, begin_date, end_date}
    - Cost: per-call (check current pricing at sandbox.co.in)
    - Free dev tier available for testing

  Stage 2 (Alternative, free): NSE appointment announcements
    - nse.announcements(symbol, category="Board Meeting") parses director changes
    - Text-based, requires NLP to extract DINs — less reliable

BEST PRACTICAL APPROACH for NIFTY 100:
  Use the nse.getIndex('NIFTY 100') to get the constituent list, then use
  BSE corporate governance XBRL submissions for board composition. This is
  free and gives structured data with DINs, designation, committee memberships.

BSE CG XBRL API:
  GET https://api.bseindia.com/BseIndiaAPI/api/getReportFilings/w?
      scripcode={bse_code}&filingType=14  (14 = Corporate Governance Report)
  Returns list of filing URLs → download ZIP → parse XML for director list.

OUTPUT:
  director_nodes.parquet  — director nodes with DIN, name, designation, category
  board_edges.parquet     — board_member edges with appointment/resignation dates
"""
import logging
import time
import json
import argparse
import requests
import pandas as pd
from pathlib import Path

log = logging.getLogger(__name__)

# BSE scrip code lookup for common NIFTY 100 tickers
# In production, load from BSE security master CSV
NSE_TO_BSE: dict[str, str] = {
    "RELIANCE": "500325",  "TCS": "532540",      "HDFCBANK": "500180",
    "ICICIBANK": "532174", "INFY": "500209",      "HINDUNILVR": "500696",
    "ITC": "500875",       "SBIN": "500112",      "BHARTIARTL": "532454",
    "BAJFINANCE": "500034","WIPRO": "507685",      "MARUTI": "532500",
    "ADANIENT": "512599",  "ADANIPORTS": "532921", "KOTAKBANK": "500247",
    "ASIANPAINT": "500820","AXISBANK": "532215",   "POWERGRID": "532898",
    "NTPC": "532555",      "ONGC": "500312",       "COALINDIA": "533278",
    "TITAN": "500114",     "ULTRACEMCO": "532538", "SUNPHARMA": "524715",
    "BAJAJFINSV": "532978","TATAMOTORS": "500570", "TATASTEEL": "500470",
    "TECHM": "532755",     "JSWSTEEL": "500228",   "HCLTECH": "532281",
    "NESTLEIND": "500790", "DRREDDY": "500124",    "CIPLA": "500087",
    "GRASIM": "500300",    "BRITANNIA": "500825",  "DIVISLAB": "532488",
    "BPCL": "500547",      "LT": "500510",         "M&M": "500520",
}

BSE_API_BASE = "https://api.bseindia.com/BseIndiaAPI/api"
RATE_SLEEP = 0.5


def fetch_bse_cg_reports(bse_code: str, session: requests.Session) -> list[dict]:
    """Fetch list of Corporate Governance report filings from BSE for a company."""
    url = f"{BSE_API_BASE}/getReportFilings/w"
    params = {
        "scripcode": bse_code,
        "filingType": "14",  # CG reports
        "Category": "Corp. Governance Report",
    }
    try:
        resp = session.get(url, params=params, timeout=15)
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, list) else data.get("Table", [])
    except Exception as exc:
        log.warning("BSE CG filings for %s: %s", bse_code, exc)
        return []


def parse_cg_xml_directors(xml_content: bytes) -> list[dict]:
    """
    Parse BSE Corporate Governance XBRL XML to extract board composition.
    The XBRL schema follows SEBI LODR format with tags like:
      <NameOfDirector>  <DIN>  <Category>  <Designation>
      <DateOfAppointment>  <DateOfCessation>
    """
    try:
        from lxml import etree
        root = etree.fromstring(xml_content)
        ns = {k: v for k, v in root.nsmap.items() if k}

        directors = []
        # Try common XBRL tag patterns for director data
        for tag_suffix in ["DetailsOfDirectors", "DirectorDetails", "BoardOfDirectors"]:
            for parent in root.iter():
                if tag_suffix.lower() in parent.tag.lower():
                    din = parent.findtext(".//{*}DIN") or parent.findtext(".//{*}Din") or ""
                    name = parent.findtext(".//{*}NameOfDirector") or parent.findtext(".//{*}Name") or ""
                    category = parent.findtext(".//{*}Category") or ""
                    designation = parent.findtext(".//{*}Designation") or ""
                    appt = parent.findtext(".//{*}DateOfAppointment") or ""
                    if name.strip():
                        directors.append({
                            "din": din.strip(),
                            "name": name.strip(),
                            "category": category.strip(),
                            "designation": designation.strip(),
                            "appointment_date": appt.strip(),
                        })
        return directors
    except Exception as exc:
        log.warning("CG XML parse error: %s", exc)
        return []


def build_director_graph(
    symbols: list[str],
    year: int = 2024,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """
    Fetch BSE CG reports for each symbol and build director nodes + board_member edges.
    Falls back to empty DataFrames if fetch fails (e.g., on cloud IP).
    """
    session = requests.Session()
    session.headers.update({
        "User-Agent": "Mozilla/5.0 (compatible; India-Corporate-Graph research script)",
        "Origin": "https://www.bseindia.com",
        "Referer": "https://www.bseindia.com/",
    })

    all_directors: dict[str, dict] = {}  # din → director info
    all_edges: list[dict] = []

    for sym in symbols:
        bse_code = NSE_TO_BSE.get(sym)
        if not bse_code:
            log.warning("No BSE code for %s, skipping", sym)
            continue

        filings = fetch_bse_cg_reports(bse_code, session)
        if not filings:
            log.warning("%s: no CG filings found", sym)
            continue

        # Use the most recent filing
        latest_url = None
        for f in filings:
            url = f.get("ATTACHMENT") or f.get("NEWATTACHMENT") or ""
            if url.endswith(".zip") or url.endswith(".xml"):
                latest_url = url
                break

        if not latest_url:
            log.warning("%s: no XML attachment in CG filings", sym)
            continue

        try:
            r = session.get(latest_url, timeout=30)
            r.raise_for_status()
            content = r.content
            # If zip, extract; if xml, use directly
            if latest_url.endswith(".zip"):
                import io, zipfile
                with zipfile.ZipFile(io.BytesIO(content)) as zf:
                    xml_names = [n for n in zf.namelist() if n.endswith(".xml")]
                    if xml_names:
                        content = zf.read(xml_names[0])
                    else:
                        log.warning("%s: no XML in zip", sym)
                        continue
            directors = parse_cg_xml_directors(content)
        except Exception as exc:
            log.warning("%s: CG XML download error: %s", sym, exc)
            directors = []

        for d in directors:
            din = d["din"] or f"DIN_UNKNOWN_{d['name'][:10]}"
            if din not in all_directors:
                all_directors[din] = d
            all_edges.append({
                "source_id": f"DIR_{din}",
                "target_id": sym,
                "edge_type": "board_member",
                "weight": 1.0,
                "year": year,
                "metadata_json": json.dumps({
                    "din": din,
                    "role": d["designation"],
                    "category": d["category"],
                    "appointment_date": d["appointment_date"],
                    "data_source": "BSE_CG_XBRL",
                }),
            })

        time.sleep(RATE_SLEEP)

    dir_nodes = []
    for din, d in all_directors.items():
        dir_nodes.append({
            "node_id": f"DIR_{din}",
            "node_type": "director",
            "name": d["name"],
            "sector": "Corporate Governance",
            "group_name": "Independent",
            "market_cap_cr": 0,
            "exchange": "N/A",
            "din": din,
            "director_category": d["category"],
        })

    nodes_df = pd.DataFrame(dir_nodes)
    edges_df = pd.DataFrame(all_edges)
    return nodes_df, edges_df


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Fetch MCA/BSE director data")
    parser.add_argument("--symbols", default="TCS,HDFCBANK,RELIANCE")
    parser.add_argument("--all-nifty100", action="store_true")
    parser.add_argument("--out", default="./mca_output")
    args = parser.parse_args()

    Path(args.out).mkdir(parents=True, exist_ok=True)

    if args.all_nifty100:
        import sys, os; sys.path.insert(0, os.path.dirname(__file__))
        from fetch_nifty100 import fetch_nifty100
        symbols = fetch_nifty100()["symbol"].tolist()
    else:
        symbols = [s.strip() for s in args.symbols.split(",")]

    log.info("Fetching board data for %d companies via BSE CG XML…", len(symbols))
    nodes_df, edges_df = build_director_graph(symbols)

    if not nodes_df.empty:
        nodes_df.to_parquet(f"{args.out}/director_nodes.parquet", index=False)
        log.info("Wrote director_nodes.parquet (%d directors)", len(nodes_df))
    if not edges_df.empty:
        edges_df.to_parquet(f"{args.out}/board_edges.parquet", index=False)
        log.info("Wrote board_edges.parquet (%d edges)", len(edges_df))
    if nodes_df.empty and edges_df.empty:
        log.warning("No director data fetched. BSE may be blocking requests or symbols need BSE codes.")


if __name__ == "__main__":
    main()
