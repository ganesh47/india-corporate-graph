#!/usr/bin/env python3
"""
Fetch company logo/favicon images for NIFTY 100 company and bank nodes.

Uses Google's public favicon service (https://www.google.com/s2/favicons)
keyed off each company's corporate domain, since it returns high-res site
icons with no API key required. Images are downloaded once and committed
to public/logos/ so the deployed app never makes a cross-origin runtime
request for them (avoids CORS/tainted-canvas issues with WebGL textures,
and doesn't depend on a third-party service being up for visitors).

Run from the data-pipeline/ directory:
  python fetch_logos.py
"""
import io
import json
import time
import urllib.request
import urllib.error
from collections import deque
from pathlib import Path

from PIL import Image

OUT_DIR = Path(__file__).parent.parent / "public" / "logos"
MANIFEST_TS_PATH = Path(__file__).parent.parent / "src" / "generated" / "logoManifest.ts"
FAVICON_URL = "https://www.google.com/s2/favicons?domain={domain}&sz=128"

# Ticker (without .NS) -> corporate domain, for nodes.parquet node_type in (company, bank)
TICKER_DOMAINS: dict[str, str] = {
    "ABB": "new.abb.com",
    "ABCAPITAL": "adityabirlacapital.com",
    "ABFRL": "abfrl.com",
    "ABSL": "adityabirlacapital.com",
    "ADANIENSOL": "www.adanienergysolutions.com",
    "ADANIENT": "adanienterprises.com",
    "ADANIGREEN": "adanigreenenergy.com",
    "ADANIPORTS": "adaniports.com",
    "ADANIPOWER": "adanipower.com",
    "AMBUJACEM": "www.ambujacement.com",
    "APOLLOHOSP": "apollohospitals.com",
    "ASIANPAINT": "asianpaints.com",
    "ATGL": "adani.com",
    "AXISBANK": "axisbank.com",
    "BAJAJ-AUTO": "bajajauto.com",
    "BAJAJFINSV": "bajajfinserv.in",
    "BAJFINANCE": "bajajfinserv.in",
    "BANDHANBNK": "bandhanbank.com",
    "BHARTIARTL": "airtel.in",
    "BRITANNIA": "britannia.co.in",
    "CHOLAFIN": "cholamandalam.com",
    "CIPLA": "cipla.com",
    "COALINDIA": "www.coalindia.in",
    "DIVISLAB": "divislabs.com",
    "DIXON": "dixoninfo.com",
    "DLF": "dlf.in",
    "DRREDDY": "drreddys.com",
    "EICHERMOT": "eichermotors.com",
    "FEDERALBNK": "federalbank.co.in",
    "GRASIM": "grasim.com",
    "HCLTECH": "www.hcltech.com",
    "HDFC": "hdfc.com",
    "HDFCAMC": "hdfcfund.com",
    "HDFCBANK": "hdfcbank.com",
    "HDFCLIFE": "hdfclife.com",
    "HEROMOTOCO": "heromotocorp.com",
    "HINDALCO": "hindalco.com",
    "HINDUNILVR": "hul.co.in",
    "ICICIBANK": "icicibank.com",
    "INDHOTEL": "ihcltata.com",
    "INDUSINDBK": "indusind.com",
    "INFY": "infosys.com",
    "IRCTC": "irctc.co.in",
    "ITC": "itcportal.com",
    "JIOFINANCE": "jiofin.in",
    "KOTAKBANK": "kotak.com",
    "LICHSGFIN": "lichousing.com",
    "LT": "larsentoubro.com",
    "LTIM": "www.ltimindtree.com",
    "M&M": "mahindra.com",
    "MARICO": "marico.com",
    "MARUTI": "marutisuzuki.com",
    "MUTHOOTFIN": "muthootfinance.com",
    "NDTV": "ndtv.com",
    "NESTLEIND": "nestle.in",
    "NETWORK18": "network18.com",
    "NTPC": "ntpc.co.in",
    "NYKAA": "nykaa.com",
    "ONGC": "ongcindia.com",
    "PAYTM": "paytm.com",
    "PIDILITIND": "pidilite.com",
    "POWERGRID": "powergrid.in",
    "RELIANCE": "ril.com",
    "SBICARD": "sbicard.com",
    "SBIN": "sbi.co.in",
    "SHREECEM": "shreecement.com",
    "SHRIRAMFIN": "shriramfinance.in",
    "SIEMENS": "siemens.co.in",
    "SUNPHARMA": "sunpharma.com",
    "TATACOMM": "tatacommunications.com",
    "TATACONSUM": "tataconsumer.com",
    "TATAMOTORS": "tatamotors.com",
    "TATAPOWER": "tatapower.com",
    "TATASTEEL": "tatasteel.com",
    "TCS": "www.tcs.com",
    "TECHM": "techmahindra.com",
    "TITAN": "titan.co.in",
    "TRENT": "trentlimited.com",
    "TVNEWS18": "news18.com",
    "ULTRACEMCO": "ultratechcement.com",
    "VOLTAS": "voltas.com",
    "WIPRO": "wipro.com",
    "YESBANK": "yesbank.in",
    "ZOMATO": "zomato.com",
}


def strip_flat_background(img: Image.Image, tolerance: int = 24) -> Image.Image:
    """Flood-fill from the image border, turning contiguous near-uniform
    background transparent. Favicons often ship as opaque squares with a
    solid (usually white) backing plate — this makes the sprite look like
    a floating icon instead of a floating white tile in the 3D scene.

    Background color is taken from the four corners rather than a mode
    over the whole border, since tightly-cropped icon art can touch the
    border and would otherwise get misdetected as "the background"."""
    img = img.convert("RGBA")
    w, h = img.size
    px = img.load()

    corners = [px[0, 0], px[w - 1, 0], px[0, h - 1], px[w - 1, h - 1]]
    bg = corners[0]
    if bg[3] == 0:
        return img  # corner already transparent

    def close(c: tuple[int, int, int, int]) -> bool:
        return all(abs(c[i] - bg[i]) <= tolerance for i in range(3))

    if not all(close(c) for c in corners):
        return img  # corners disagree — no single flat background to key off

    visited = bytearray(w * h)
    q: deque[tuple[int, int]] = deque()
    for x in range(w):
        q.append((x, 0))
        q.append((x, h - 1))
    for y in range(h):
        q.append((0, y))
        q.append((w - 1, y))

    while q:
        x, y = q.popleft()
        if x < 0 or y < 0 or x >= w or y >= h:
            continue
        idx = y * w + x
        if visited[idx]:
            continue
        visited[idx] = 1
        c = px[x, y]
        if not close(c):
            continue
        px[x, y] = (c[0], c[1], c[2], 0)
        q.extend([(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)])

    return img


def fetch_logo(ticker: str, domain: str) -> bool:
    dest = OUT_DIR / f"{ticker}.png"
    url = FAVICON_URL.format(domain=domain)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as resp:
            data = resp.read()
        img = strip_flat_background(Image.open(io.BytesIO(data)))
        img.save(dest, format="PNG")
        print(f"  {ticker}: OK ({len(data)}B)")
        return True
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError) as e:
        print(f"  {ticker}: FAILED ({e})")
        return False


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest: list[str] = []
    for ticker, domain in TICKER_DOMAINS.items():
        if fetch_logo(ticker, domain):
            manifest.append(ticker)
        time.sleep(0.05)

    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(sorted(manifest), indent=2))

    MANIFEST_TS_PATH.parent.mkdir(parents=True, exist_ok=True)
    ts_content = (
        "// Auto-generated by data-pipeline/fetch_logos.py — do not edit by hand.\n"
        f"export const LOGO_TICKERS: ReadonlySet<string> = new Set({json.dumps(sorted(manifest))})\n"
    )
    MANIFEST_TS_PATH.write_text(ts_content)

    print(f"\n{len(manifest)}/{len(TICKER_DOMAINS)} logos fetched -> {OUT_DIR}")
    print(f"Manifest written -> {manifest_path}")
    print(f"TS manifest written -> {MANIFEST_TS_PATH}")


if __name__ == "__main__":
    main()
