"""Enrichment/identity regression checks with no network or published-file writes."""
import copy
import hashlib
import json
import sys
import types
from pathlib import Path

import pandas as pd
import pytest

import generate_nodes as nodes_module
import generate_real_fundamentals as finance
from fetch_nifty100 import fetch_nifty100
from merge_roster_fragments import merge
from publish_directors import canonicalize, validation_errors

RESEARCH = Path(__file__).resolve().parents[1] / "research"


def bundle():
    return json.loads((RESEARCH / "directors_reviewed.json").read_text())


def test_universe_first_nodes_and_all_nine_target_banks():
    expected = {(c['company_key'], c['node_id'], c['isin']) for c in bundle()['company_universe'] if c['in_nifty100']}
    nodes = nodes_module.build_nodes()
    target = nodes[nodes.in_nifty100]
    assert len(target) == 100
    assert set(target.node_id) == {row[1] for row in expected}
    assert set(target[target.node_type == 'bank'].node_id) == {'AXISBANK.NS','BANKBARODA.NS','CANBK.NS','HDFCBANK.NS','ICICIBANK.NS','KOTAKBANK.NS','PNB.NS','SBIN.NS','UNIONBANK.NS'}
    assert target.market_cap_cr.isna().all()  # facts arrive only after enrichment
    pinned = fetch_nifty100()
    assert {(r.company_key, r.node_id, r.isin) for r in pinned.itertuples()} == expected


def test_offline_projection_keeps_unknown_null_and_dated_metadata(tmp_path):
    nodes_module.generate_nodes(tmp_path)
    known = finance._observation('ABB.NS','revenue_cr',value=10.0,value_status='provider_reported',missing_reason=None,source_url='https://example.com/issuer/report',retrieved_at='2026-10-02T10:00:00+00:00',reporting_period='FY2026',period_end_date='2026-03-31')
    path=tmp_path/'input.json';path.write_text(json.dumps({'observations':[known]}))
    result=finance.generate_fundamentals(tmp_path,path)
    assert len(result['fundamentals'])==100
    assert len(result['financial_observations'])==600
    assert not result['financial_observations'].duplicated(['node_id','metric']).any()
    assert set(result['financial_observations'].metric)==set(finance.METRICS)
    projected=result['fundamentals'].set_index('node_id')
    assert projected.at['ABB.NS','revenue_cr']==10.0
    assert pd.isna(projected.at['ABB.NS','employees'])
    metadata=json.loads(projected.at['ABB.NS','metadata_json'])
    assert metadata['revenue_cr']['period_end_date']=='2026-03-31'
    assert metadata['employees']['value_status']=='not_attempted'
    assert metadata['employees']['missing_reason']
    unknown=result['financial_observations'][result['financial_observations'].value.isna()]
    assert unknown.missing_reason.notna().all()
    assert pd.read_parquet(tmp_path/'nodes.parquet').query("node_id == 'ABB.NS'").market_cap_cr.isna().all()


def test_offline_projection_rejects_out_of_scope_company(tmp_path):
    path=tmp_path/'input.json';path.write_text(json.dumps({'observations':[{'node_id':'UNPINNED.NS','metric':'revenue_cr','value':1}]}))
    with pytest.raises(ValueError,match='outside the pinned universe'):
        finance.generate_fundamentals(tmp_path,path)


def test_acquisition_currency_derivation_and_capture_provenance(tmp_path,monkeypatch):
    # Optional provider dependency is replaced before import; CI stays offline.
    root=tmp_path/'pipeline';(root/'research').mkdir(parents=True)
    (root/'research'/'directors_reviewed.json').write_text(json.dumps(bundle()))
    monkeypatch.setattr(finance,'ROOT',root)
    monkeypatch.setattr(finance,'_now',lambda:'2026-10-02T10:00:00+00:00')
    class FakeTicker:
        def __init__(self,symbol):self.symbol=symbol
        @property
        def info(self):return {'regularMarketPrice':96.3,'regularMarketTime':1790935200}
        def get_info(self):
            result={'currency':'INR','financialCurrency':'INR','marketCap':1e8,'fullTimeEmployees':10,'totalRevenue':2e8,'totalDebt':3e8,'bookValue':10,'sharesOutstanding':1e7,'heldPercentInsiders':0.25,'regularMarketTime':1790935200,'mostRecentQuarter':1782777600}
            if self.symbol=='INFY.NS':result['financialCurrency']='USD'
            if self.symbol=='ABB.NS':result['financialCurrency']='EUR'
            if self.symbol=='CANBK.NS':result['fullTimeEmployees']=None
            return result
    monkeypatch.setitem(sys.modules,'yfinance',types.SimpleNamespace(Ticker=FakeTicker))
    result=finance.acquire(root/'research'/'financial_inputs.json')
    rows={(r['node_id'],r['metric']):r for r in result['observations']}
    assert len(result['attempts'])==100 and len(result['observations'])==600
    assert rows['INFY.NS','revenue_cr']['value']==pytest.approx(20*96.3)
    assert rows['INFY.NS','revenue_cr']['fx_rate']==96.3
    assert rows['INFY.NS','revenue_cr']['fx_source_url']
    assert rows['ABB.NS','revenue_cr']['value'] is None
    assert 'EUR' in rows['ABB.NS','revenue_cr']['missing_reason']
    assert rows['CANBK.NS','employees']['value'] is None
    book=rows['ABB.NS','book_value_cr']
    assert book['value']==10 and book['value_status']=='provider_derived'
    assert 'shares outstanding' in book['reporting_period']
    assert book['period_end_date'] is None  # no unsupported shared-period inference
    assert len(result['sources'])==100
    for source in result['sources']:
        assert source['document_sha256'] is None
        assert source['archive_kind']=='derived_observation_capture'
        archived=root/source['archive_path']
        assert hashlib.sha256(archived.read_bytes()).hexdigest()==source['archive_sha256']
    capture=json.loads((root/'research/evidence/financial_ABB.json').read_text())
    assert capture['not_raw_http_response']
    assert capture['attempt']['provider_fields']['bookValue']==10
    assert 'address1' not in capture['attempt']['provider_fields']


def test_rebuild_preserves_all_verified_repairs_and_unresolved_identity_isolation(tmp_path):
    p=tmp_path/'reviewed.json';p.write_text(json.dumps(bundle()))
    first=merge(p,RESEARCH/'fragments');first_bytes=p.read_bytes()
    second=merge(p,RESEARCH/'fragments')
    assert p.read_bytes()==first_bytes
    frames=canonicalize(second)
    assert validation_errors(frames,require_complete=True)==[]
    ledger=json.loads((RESEARCH/'identity_resolutions.json').read_text())
    directors=frames['directors'].set_index('director_key')
    appointments=frames['board_appointments']
    assert len(ledger['resolutions'])==44
    for repair in ledger['resolutions']:
        assert directors.at[repair['director_key'],'din']==repair['verified_din']
        assert directors.at[repair['director_key'],'canonical_name']==repair['canonical_name']
        assert ((appointments.company_key==repair['company_key']) & (appointments.director_key==repair['director_key']) & (appointments.source_id==repair['membership_source_id'])).any()
    provisional=frames['directors'][frames['directors'].is_provisional]
    assert provisional.din.isna().all()
    assert provisional.director_key.str.startswith('PROV_').all()
    assert int(provisional.shape[0])==535


def test_original_research_queues_have_individual_outcomes_and_reject_bank_placeholders():
    review=json.loads((RESEARCH/'board_identity_review.json').read_text())
    identities=review['original_provisional_identity_reviews'];fallbacks=review['original_fallback_roster_reviews']
    assert len(identities)==579 and len(fallbacks)==60
    assert len({r['original_director_key'] for r in identities})==579
    assert len({r['company_key'] for r in fallbacks})==60
    assert all(r['review_status'] and r['reason'] and r['source_attempt_ids'] for r in identities+fallbacks)
    assert sum(r['review_status']=='verified_company_primary_DIN' for r in identities)==44
    rejected=[r for r in identities if r['review_status']=='rejected_nearby_number_or_dummy_DIN']
    assert len(rejected)==6
    assert all(not r.get('verified_din') for r in rejected)
    assert {'Swati Gupta','Uma Sankar','Pankaj Sharma','Jatinder Singh Bajaj','Manoranjan Mishra','Ashish Madhaorao More'}=={r['name'] for r in rejected}
