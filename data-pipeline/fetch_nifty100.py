#!/usr/bin/env python3
"""Read the pinned reviewed universe; current catalog acquisition is separate.

A failed network request never silently substitutes old symbols, missing ISINs,
or a new universe. Current industry observations can be matched to pinned ISINs.
"""
from __future__ import annotations
import argparse
import hashlib
import io
import json
from datetime import datetime,timezone
from pathlib import Path
import pandas as pd

ROOT=Path(__file__).resolve().parent
NIFTY100_CSV_URL='https://nsearchives.nseindia.com/content/indices/ind_nifty100list.csv'
DEFAULT_UNIVERSE=ROOT/'research'/'directors_reviewed.json'


def fetch_nifty100(universe_path: str|Path=DEFAULT_UNIVERSE) -> pd.DataFrame:
    """Compatibility entry point: the exact reviewed 9August2026 target."""
    bundle=json.loads(Path(universe_path).read_text(encoding='utf-8'))
    companies=[c for c in bundle['company_universe'] if c.get('in_nifty100')]
    if len(companies)!=100 or len({c['company_key'] for c in companies})!=100:
        raise ValueError('Pinned universe must contain exactly100unique company keys')
    if any(not c.get('isin') or not c.get('nse_symbol') for c in companies):
        raise ValueError('Pinned universe must retain verified NSEsymbol andISIN')
    return pd.DataFrame([{'company_key':c['company_key'],'symbol':c['nse_symbol'],'company_name':c['legal_name'],'isin':c['isin'],'node_id':c['node_id'],'sector':None,'universe_snapshot_date':bundle.get('snapshot_date','2026-08-09')} for c in companies]).sort_values('symbol').reset_index(drop=True)


def fetch_current_catalog() -> tuple[pd.DataFrame,dict]:
    """Optional acquisition, never an automatic replacement for the pinned list."""
    import requests
    response=requests.get(NIFTY100_CSV_URL,timeout=(8,25),headers={'User-Agent':'Mozilla/5.0 (compatible; CorporateGraphSourceReview/1.0)'})
    response.raise_for_status();frame=pd.read_csv(io.BytesIO(response.content));frame.columns=[c.strip() for c in frame.columns]
    required={'Company Name','Industry','Symbol','ISIN Code'}
    if not required.issubset(frame.columns):raise ValueError('Official CSV is missing required classification/crosswalk columns')
    metadata={'source_url':NIFTY100_CSV_URL,'retrieved_at':datetime.now(timezone.utc).isoformat(timespec='seconds'),'document_sha256':hashlib.sha256(response.content).hexdigest(),'http_last_modified':response.headers.get('Last-Modified'),'universe_replacement_authorized':False}
    return frame,metadata

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--current-catalog',action='store_true');parser.add_argument('--universe',type=Path,default=DEFAULT_UNIVERSE);args=parser.parse_args()
    if args.current_catalog:
        frame,metadata=fetch_current_catalog();print(frame.to_string(index=False));print(json.dumps(metadata,indent=2))
    else:print(fetch_nifty100(args.universe).to_string(index=False))
