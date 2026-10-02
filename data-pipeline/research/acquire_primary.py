#!/usr/bin/env python3
"""Record actual source attempts for each pinned company, without publishing facts.

Download only official issuer/exchange URLs already in the reviewed manifest.
The attempt ledger preserves HTTP outcome/date/hash. Current live content is never
backdated or declared to establish the 9 August board baseline. No names are merged.
"""
from __future__ import annotations
import argparse
import concurrent.futures
import hashlib
import importlib.util
import io
import json
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
import pandas as pd
import requests

ROOT = Path(__file__).resolve().parent
BUNDLE = ROOT / "directors_reviewed.json"
HEADERS = {"User-Agent":"Mozilla/5.0 (compatible; CorporateGraphSourceReview/1.0)", "Accept":"text/html,application/pdf,text/csv,application/xml;q=0.9,*/*;q=0.5"}
NIFTY_URL = "https://nsearchives.nseindia.com/content/indices/ind_nifty100list.csv"


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def request_one(company: dict, source: dict) -> dict:
    url = source["canonical_url"]
    result = {"company_key":company["company_key"], "source_id":source["source_id"], "source_url":url, "attempted_at":now(), "source_period_end_date":source.get("period_end_date"), "publication_date":source.get("publication_date"), "cutoff":"2026-08-09", "request_status":"source_unavailable", "http_status":None, "response_sha256":None, "content_type":None, "board_outcome":"requires_cutoff_valid_source_review", "identity_outcome":"requires_primary_DIN_review", "reason":None}
    try:
        response = requests.get(url, headers=HEADERS, timeout=(8,22))
        result.update(http_status=response.status_code, content_type=response.headers.get("Content-Type"), response_sha256=hashlib.sha256(response.content).hexdigest(), retrieved_at=now(), response_bytes=len(response.content))
        response.raise_for_status()
        # Successful retrieval still does not validate a board roster or a DIN.
        result["request_status"] = "response_received"
        result["reason"] = "Source retrieved; content requires manual board/DIN review and proof that the evidence was available by the cutoff. A current live page is not a historical capture."
        if b"captcha" in response.content[:3000].lower() or b"access denied" in response.content[:1000].lower():
            result.update(request_status="access_challenge", reason="HTTP response contains an access challenge; it is not reviewed source evidence")
    except Exception as exc:
        result["reason"] = f"Primary source request failed: {type(exc).__name__}: {str(exc)[:220]}"
    return result


def acquire(output: Path) -> dict:
    bundle = json.loads(BUNDLE.read_text(encoding="utf-8"))
    sources = {source["source_id"]:source for source in bundle["director_sources"]}
    companies = [company for company in bundle["company_universe"] if company.get("in_nifty100")]
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        futures = {pool.submit(request_one,company,sources[company["source_id"]]):company for company in companies}
        for future in concurrent.futures.as_completed(futures):
            result = future.result(); results.append(result)
            print(f"{result['company_key']}: {result['request_status']} {result['http_status']}",flush=True)
    by_company = {item["company_key"]:item for item in results}
    provisional = [d for d in bundle["directors"] if d.get("din") in (None,"","00000000","00000001","99999999")]
    # Director rows don't all carry scope; appointments establish the one company.
    scope = {}
    for appt in bundle["board_appointments"]:
        scope.setdefault(appt["director_key"],set()).add(appt["company_key"])
    identity_reviews = []
    for director in provisional:
        company_keys=sorted(scope.get(director["director_key"],set()))
        attempts=[by_company[key] for key in company_keys if key in by_company]
        identity_reviews.append({"original_director_key":director["director_key"], "name":director["canonical_name"], "company_keys":company_keys, "review_status":"unresolved_after_source_attempt", "reason":"No DIN has been manually verified from cutoff-valid primary evidence; source retrieval is not identity verification", "source_attempt_ids":[attempt["source_id"] for attempt in attempts], "source_attempt_statuses":[attempt["request_status"] for attempt in attempts]})
    fallback_reviews = []
    for company in companies:
        if company.get("coverage_status") != "reviewed_fallback":continue
        attempt = by_company[company["company_key"]]
        fallback_reviews.append({"company_key":company["company_key"], "prior_source_id":company["source_id"], "review_status":"fallback_retained_after_source_attempt", "reason":"No replacement complete roster has yet been manually verified from primary evidence available by 9 August 2026", "source_attempt_ids":[attempt["source_id"]], "source_attempt_statuses":[attempt["request_status"]]})
    data={"schema_version":1,"universe_snapshot_date":"2026-08-09","generated_at":now(),"company_source_attempts":sorted(results,key=lambda x:x["company_key"]),"original_provisional_identity_reviews":sorted(identity_reviews,key=lambda x:x["original_director_key"]),"original_fallback_roster_reviews":sorted(fallback_reviews,key=lambda x:x["company_key"])}
    output.write_text(json.dumps(data,indent=2,sort_keys=True,ensure_ascii=False)+"\n",encoding="utf-8")
    return data


def classifications(output: Path) -> dict:
    bundle=json.loads(BUNDLE.read_text(encoding="utf-8")); retrieved=now()
    previous = {row['company_key']:row for row in json.loads(output.read_text(encoding='utf-8')).get('companies',[])} if output.exists() else {}
    companies=[c for c in bundle["company_universe"] if c.get("in_nifty100")]
    try:
        response=requests.get(NIFTY_URL,headers=HEADERS,timeout=(8,25)); response.raise_for_status()
        digest=hashlib.sha256(response.content).hexdigest()
        frame=pd.read_csv(io.BytesIO(response.content)); frame.columns=[c.strip() for c in frame.columns]
        by_isin={str(row.get("ISIN Code","")).strip():row for row in frame.to_dict("records")}
        fetch_status="response_received"; error=None
    except Exception as exc:
        by_isin={};digest=None;fetch_status="source_unavailable";error=f"{type(exc).__name__}: {str(exc)[:220]}"
    rows=[]
    for company in companies:
        source=by_isin.get(company["isin"]); industry=source.get("Industry") if source else None
        row={"group_name":None,"group_status":"unresolved_after_source_attempt","group_source_id":company["source_id"],"group_reason":"Primary affiliation evidence requires separate company-specific review"}
        row.update(previous.get(company['company_key'],{}))
        row.update({"company_key":company["company_key"],"node_id":company["node_id"],"isin":company["isin"],"sector":industry,"sector_status":"verified" if industry else "unresolved_after_source_attempt","sector_source_url":NIFTY_URL,"sector_retrieved_at":retrieved,"sector_document_sha256":digest,"sector_as_of_date":retrieved[:10],"sector_reason":None if industry else error or "Pinned company ISIN not present in the current official classification CSV", "classification_request_status":fetch_status})
        rows.append(row)
    data={"schema_version":1,"universe_snapshot_date":"2026-08-09","classification_policy":"Current official industry observation matched by ISIN; never replaces the pinned universe. Business group requires separate primary review.","generated_at":now(),"companies":rows}
    output.write_text(json.dumps(data,indent=2,sort_keys=True,ensure_ascii=False)+"\n",encoding="utf-8")
    return data


def review_content(output: Path, cache_dir: Path) -> dict:
    """Individual searches of actual source text; candidates are not auto-merges.

    Raw public working documents are kept in a temporary directory, not shipped.
    The checked-in ledger retains only board-relevant names/DIN candidates and
    locators, never addresses, PAN, birth dates, signatures or pay information.
    """
    from bs4 import BeautifulSoup
    from pypdf import PdfReader
    import unicodedata
    data=json.loads(output.read_text(encoding="utf-8"));cache_dir.mkdir(parents=True,exist_ok=True)
    def text_key(text):
        return ''.join(c for c in unicodedata.normalize('NFKD',text).casefold() if c.isalnum())
    def download(attempt):
        path=cache_dir/(attempt['source_id']+'.source')
        record={'company_key':attempt['company_key'],'source_id':attempt['source_id'],'source_url':attempt['source_url'],'attempted_at':now(),'request_status':'source_unavailable','reason':None,'document_sha256':None,'page_count':0}
        try:
            response=requests.get(attempt['source_url'],headers=HEADERS,timeout=(8,22));record['http_status']=response.status_code;response.raise_for_status()
            raw=response.content;record['document_sha256']=hashlib.sha256(raw).hexdigest();record['retrieved_at']=now();path.write_bytes(raw)
            if b'access denied' in raw[:1000].lower() or b'<title>captcha' in raw[:3000].lower():
                record['request_status']='access_challenge'
                raise ValueError('Source returned an access challenge, not a reviewed document')
            if raw.startswith(b'%PDF'):
                reader=PdfReader(io.BytesIO(raw));pages=[page.extract_text() or '' for page in reader.pages];record['source_format']='PDF';record['page_count']=len(pages)
            else:
                soup=BeautifulSoup(raw,'html.parser')
                for item in soup(['script','style','noscript','header','footer']):item.decompose()
                pages=[soup.get_text(' ',strip=True)];record['source_format']='HTML';record['page_count']=1
            if not any(page.strip() for page in pages):raise ValueError('No extractable source text; manual image/JavaScript review required')
            record['request_status']='source_text_extracted';record['reason']='Content extracted for individual name/DIN searches; no automatic verification or cutoff upgrade'
            return record,pages
        except Exception as exc:
            record['reason']=f'{type(exc).__name__}: {str(exc)[:220]}';return record,[]
    records={};pages_by_source={}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for record,pages in pool.map(download,data['company_source_attempts']):
            records[record['source_id']]=record;pages_by_source[record['source_id']]=pages
            print(f"{record['company_key']}: {record['request_status']} pages={record['page_count']}",flush=True)
    for item in data['original_provisional_identity_reviews']:
        needle=text_key(item['name']);matches=[];failures=[]
        for source_id in item['source_attempt_ids']:
            record=records[source_id];pages=pages_by_source[source_id]
            if not pages:failures.append(record['reason']);continue
            for page_number,text in enumerate(pages,1):
                normalized=text_key(text)
                if needle not in normalized:continue
                # Build a punctuation/whitespace tolerant exact-name pattern.
                chars=[re.escape(c) for c in unicodedata.normalize('NFKD',item['name']) if c.isalnum()]
                match=re.search(r'[\W_]*'.join(chars),unicodedata.normalize('NFKD',text),re.IGNORECASE)
                nearby=text[max(0,match.start()-160):match.end()+220] if match else ''
                candidates=sorted({din for din in re.findall(r'(?<!\d)(\d{8})(?!\d)',nearby) if din not in {'00000000','00000001','99999999'}})
                matches.append({'source_id':source_id,'source_url':record['source_url'],'document_sha256':record['document_sha256'],'evidence_locator':f"{record['source_format']} page {page_number}; exact normalized name match",'matched_name':item['name'],'nearby_eight_digit_candidates':candidates,'has_DIN_label_in_context':bool(re.search(r'\bDIN\b|Director.?Identification',nearby,re.I))})
        item['content_reviewed_at']=now();item['name_matches']=matches
        if matches:
            any_din=any(m['nearby_eight_digit_candidates'] for m in matches)
            item['review_status']='DIN_candidates_require_manual_verification' if any_din else 'name_found_DIN_not_located'
            item['reason']='Exact name found in this company source; nearby digit candidates require table/context and cutoff review, not a name merge' if any_din else 'Exact name found in this company source, but no valid eight-digit DIN was located in its nearby text'
        elif failures and len(failures)==len(item['source_attempt_ids']):
            item['review_status']='source_unavailable_for_individual_review';item['reason']='; '.join(failures)
        else:
            item['review_status']='name_not_found_in_extracted_company_source';item['reason']='This individual name was searched in the cited company source; no exact punctuation-insensitive match was found. Image/alias or additional filing review may be required'
    for item in data['original_fallback_roster_reviews']:
        source_id=item['prior_source_id'];record=records[source_id];item['content_reviewed_at']=now();item['source_document_sha256']=record['document_sha256'];item['source_content_status']=record['request_status'];item['source_format']=record.get('source_format');item['source_pages']=record['page_count']
        prior=next(a for a in data['company_source_attempts'] if a['source_id']==source_id)
        item['review_status']='fallback_retained_source_period_reviewed' if record['request_status']=='source_text_extracted' else 'fallback_retained_source_unavailable'
        period=prior.get('source_period_end_date')
        item['reason']=(f"Existing source period is {period or 'undated'}; extracted source has not been verified as a complete replacement roster at the preferred June2026 period available by the cutoff" if record['request_status']=='source_text_extracted' else f"Existing primary source could not be text-reviewed: {record['reason']}; fallback preserved")
    data['content_source_attempts']=sorted(records.values(),key=lambda x:x['company_key']);data['content_reviewed_at']=now();output.write_text(json.dumps(data,indent=2,sort_keys=True,ensure_ascii=False)+'\n',encoding='utf-8');return data

if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument("--attempts-output",type=Path,default=ROOT/"board_identity_review.json");parser.add_argument("--classification-output",type=Path,default=ROOT/"company_enrichment.json");parser.add_argument('--review-content',action='store_true');parser.add_argument('--cache-dir',type=Path,default=Path('/tmp/icg-primary-source-review'))
    args=parser.parse_args()
    if args.review_content:review_content(args.attempts_output,args.cache_dir)
    else:acquire(args.attempts_output);classifications(args.classification_output)
