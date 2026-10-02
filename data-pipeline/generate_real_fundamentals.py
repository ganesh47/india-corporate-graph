#!/usr/bin/env python3
"""Acquire dated observations, then publish deterministic offline projections.

Acquisition writes reviewed input JSON only. Publication never contacts a provider.
Aggregate Yahoo insider holdings are measures, never attributed ownership edges.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
import pandas as pd

ROOT = Path(__file__).resolve().parent
DEFAULT_INPUT = ROOT / "research" / "financial_inputs.json"
METRICS = ("market_cap_cr", "employees", "revenue_cr", "book_value_cr", "total_debt_cr", "insider_holding_pct")
OBSERVATION_COLUMNS = ["observation_id", "node_id", "metric", "value", "unit", "currency", "reporting_period", "period_end_date", "as_of_date", "retrieved_at", "source_url", "source_type", "document_sha256", "statement_scope", "value_status", "missing_reason", "fx_rate", "fx_source_url", "fx_as_of_date"]
NUMERIC_COLUMNS = {"value", "fx_rate"}
CR = 1e7


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _finite(value: Any) -> float | None:
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def _epoch_date(value: Any) -> str | None:
    number = _finite(value)
    return datetime.fromtimestamp(number, timezone.utc).date().isoformat() if number else None


def _observation(node_id: str, metric: str, **facts: Any) -> dict[str, Any]:
    row = {column: None for column in OBSERVATION_COLUMNS}
    row.update(node_id=node_id, metric=metric, unit="people" if metric == "employees" else "%" if metric == "insider_holding_pct" else "crore", currency=None if metric in {"employees", "insider_holding_pct"} else "INR", reporting_period="Unknown", statement_scope="provider_unspecified", value_status="not_attempted", missing_reason="Acquisition has not yet run")
    row.update(facts)
    token = json.dumps([node_id, metric, row.get("period_end_date"), row.get("as_of_date"), row.get("retrieved_at"), row.get("source_url")], ensure_ascii=False)
    row["observation_id"] = "FIN_" + hashlib.sha256(token.encode()).hexdigest()[:20]
    row["value"] = _finite(row["value"])
    return row


def generate_fundamentals(output_dir: str | Path, input_path: str | Path = DEFAULT_INPUT) -> dict[str, pd.DataFrame]:
    """Publish exactly the pinned companies from a saved acquisition/review input."""
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    cache = json.loads(Path(input_path).read_text(encoding="utf-8"))
    universe = json.loads((ROOT / "research" / "directors_reviewed.json").read_text(encoding="utf-8"))
    target = {row["node_id"] for row in universe["company_universe"] if row.get("in_nifty100")}
    if len(target) != 100:
        raise ValueError("Expected the pinned 100-company universe")
    saved = {(row["node_id"], row["metric"]): row for row in cache.get("observations", [])}
    unknown = {node_id for node_id, _ in saved} - target
    if unknown:
        raise ValueError(f"Financial input contains companies outside the pinned universe: {sorted(unknown)}")
    observations = []
    for node_id in sorted(target):
        for metric in METRICS:
            facts = dict(saved.get((node_id, metric), {}))
            facts.pop("node_id", None); facts.pop("metric", None); facts.pop("observation_id", None)
            observations.append(_observation(node_id, metric, **facts))
    frame = pd.DataFrame(observations, columns=OBSERVATION_COLUMNS)
    for column in OBSERVATION_COLUMNS:
        frame[column] = pd.to_numeric(frame[column], errors="coerce").astype("float64") if column in NUMERIC_COLUMNS else frame[column].astype("string")
    rows = []
    for node_id in sorted(target):
        selected = [row for row in observations if row["node_id"] == node_id]
        metadata = {row["metric"]: {key: value for key, value in row.items() if key not in {"node_id", "metric", "value"}} for row in selected}
        row = {"node_id": node_id, **{metric: next(item["value"] for item in selected if item["metric"] == metric) for metric in METRICS if metric not in {"market_cap_cr", "insider_holding_pct"}}, "metadata_json": json.dumps(metadata, sort_keys=True, ensure_ascii=False)}
        rows.append(row)
    fundamentals = pd.DataFrame(rows)
    for metric in METRICS:
        if metric in fundamentals.columns:
            fundamentals[metric] = pd.to_numeric(fundamentals[metric], errors="coerce").astype("float64")
    fundamentals.to_parquet(output_dir / "fundamentals.parquet", index=False)
    frame.to_parquet(output_dir / "financial_observations.parquet", index=False)
    nodes_path = output_dir / "nodes.parquet"
    if nodes_path.exists():
        nodes = pd.read_parquet(nodes_path)
        caps = {row["node_id"]: row["value"] for row in observations if row["metric"] == "market_cap_cr"}
        corporate = nodes.node_type.isin(["company", "bank", "external_company"])
        nodes.loc[corporate, "market_cap_cr"] = nodes.loc[corporate, "node_id"].map(caps)
        nodes.to_parquet(nodes_path, index=False)
    return {"fundamentals": fundamentals, "financial_observations": frame}


def archive_captures(cache: dict[str, Any], evidence_dir: Path | None = None) -> dict[str, Any]:
    """Archive privacy-scoped provider extracts with an explicitly derived hash.

    yfinance returns parsed fields, not original HTTP document bytes. Its capture
    hash therefore belongs in archive_sha256, never document_sha256.
    """
    evidence_dir = evidence_dir or ROOT / "research" / "evidence"
    evidence_dir.mkdir(parents=True, exist_ok=True)
    sources = []
    for attempt in cache.get("attempts", []):
        node_id = attempt["node_id"]
        rows = [row for row in cache["observations"] if row["node_id"] == node_id]
        payload = {"capture_kind": "derived_provider_observation_capture", "not_raw_http_response": True,
                   "attempt": attempt, "observations": rows}
        path = evidence_dir / f"financial_{node_id.removesuffix('.NS')}.json"
        raw = (json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n").encode()
        path.write_bytes(raw)
        date = attempt["retrieved_at"][:10]
        try:
            archive_path = str(path.relative_to(ROOT))
        except ValueError:
            archive_path = str(path)
        sources.append({
            "source_id": f"SRC_YF_{node_id.removesuffix('.NS')}_{date.replace('-', '')}",
            "company_key": attempt["company_key"], "canonical_url": attempt["source_url"],
            "source_type": "yahoo_finance_observation_capture", "reporting_period": "Measure-specific periods; undisclosed periods remain unknown",
            "period_end_date": None, "retrieved_at": attempt["retrieved_at"], "verified_at": None,
            "document_sha256": None, "archive_sha256": hashlib.sha256(raw).hexdigest(),
            "evidence_locator": "Saved provider field/derived observations; archive is not the raw HTTP response",
            "review_status": "provider_reported_not_primary_filing", "is_fallback": False,
            "staleness_reason": None, "publication_date": None, "observed_as_of": date,
            "archive_status": "derived_observation_capture", "archive_kind": "derived_observation_capture", "archive_path": archive_path,
        })
    cache["sources"] = sources
    return cache


def acquire(input_path: str | Path = DEFAULT_INPUT) -> dict[str, Any]:
    """Attempt every pinned company; save failures alongside successful fields.

    yfinance is an acquisition-only optional dependency. Its absence is explicit,
    rather than substituting undated legacy values. No output Parquets are touched.
    """
    import concurrent.futures
    universe = json.loads((ROOT / "research" / "directors_reviewed.json").read_text(encoding="utf-8"))
    companies = [row for row in universe["company_universe"] if row.get("in_nifty100")]
    try:
        import yfinance as yf
    except ImportError as exc:
        raise RuntimeError("Acquisition requires yfinance; offline publishing does not") from exc
    fx = None
    fx_as_of = None
    fx_time = _now()
    try:
        fx_info = yf.Ticker("INR=X").info
        fx = _finite(fx_info.get("regularMarketPrice"))
        fx_as_of = _epoch_date(fx_info.get("regularMarketTime"))
    except Exception:
        pass
    fx_url = "https://finance.yahoo.com/quote/INR%3DX/"
    def fetch(company: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        node_id = company["node_id"]
        retrieved = _now()
        url = f"https://finance.yahoo.com/quote/{node_id}/financials/"
        try:
            info = yf.Ticker(node_id).get_info() or {}
            if not info:
                raise ValueError("Provider returned no company fields")
        except Exception as exc:
            reason = f"Yahoo Finance request failed: {type(exc).__name__}: {str(exc)[:180]}"
            attempt = {"company_key": company["company_key"], "node_id": node_id, "source_url": url, "retrieved_at": retrieved, "status": "source_unavailable", "reason": reason}
            return attempt, [_observation(node_id, metric, retrieved_at=retrieved, source_url=url, source_type="yahoo_finance", value_status="source_unavailable", missing_reason=reason) for metric in METRICS]
        quote_date = _epoch_date(info.get("regularMarketTime"))
        fiscal_date = _epoch_date(info.get("lastFiscalYearEnd"))
        quarter_date = _epoch_date(info.get("mostRecentQuarter"))
        financial_currency = info.get("financialCurrency")
        quote_currency = info.get("currency")
        conversion = 1.0 if financial_currency == "INR" else fx if financial_currency == "USD" else None
        raw = {"market_cap_cr": info.get("marketCap"), "employees": info.get("fullTimeEmployees"), "revenue_cr": info.get("totalRevenue"), "total_debt_cr": info.get("totalDebt"), "book_value_cr": None, "insider_holding_pct": info.get("heldPercentInsiders")}
        if _finite(info.get("bookValue")) is not None and _finite(info.get("sharesOutstanding")) is not None:
            raw["book_value_cr"] = float(info["bookValue"]) * float(info["sharesOutstanding"])
        rows = []
        for metric in METRICS:
            value = _finite(raw[metric]); reason = None
            period = "Provider did not disclose a measure-specific period"; period_end = None; as_of = None
            currency = None if metric in {"employees", "insider_holding_pct"} else "INR"
            fx_used = None
            if metric == "market_cap_cr":
                as_of = quote_date; period = "Market capitalization at provider quote time" if as_of else period
                if quote_currency != "INR": value = None; reason = "Quote currency is not verified INR"
                elif value is not None: value /= CR
            elif metric in {"revenue_cr", "total_debt_cr"}:
                period = "Provider trailing revenue; exact measure period was not disclosed" if metric == "revenue_cr" else "Provider balance-sheet debt; exact measure period was not disclosed"
                if conversion is None: value = None; reason = f"Unsupported or unknown financial currency: {financial_currency}"
                elif value is not None: value = value * conversion / CR; fx_used = conversion if financial_currency == "USD" else None
            elif metric == "book_value_cr":
                # This is a provider derivation, not a dated annual equity fact.
                period = "Derived from provider book value per share × shares outstanding; period unknown"
                if quote_currency != "INR": value = None; reason = "Book-value display currency is not verified INR"
                elif value is not None: value /= CR
            elif metric == "insider_holding_pct" and value is not None:
                value *= 100
            if value is None and not reason: reason = "Metric was not disclosed in the provider response"
            rows.append(_observation(node_id, metric, value=value, source_url=url, source_type="yahoo_finance", retrieved_at=retrieved, reporting_period=period, period_end_date=period_end, as_of_date=as_of, statement_scope="provider_unspecified", value_status=("provider_derived" if metric == "book_value_cr" else "provider_reported") if value is not None else "not_disclosed", missing_reason=reason, currency=currency, fx_rate=fx_used, fx_source_url=fx_url if fx_used else None, fx_as_of_date=fx_as_of if fx_used else None))
        retained_fields = ("currency", "financialCurrency", "regularMarketTime", "lastFiscalYearEnd", "mostRecentQuarter", "marketCap", "fullTimeEmployees", "totalRevenue", "totalDebt", "bookValue", "sharesOutstanding", "heldPercentInsiders")
        attempt = {"company_key": company["company_key"], "node_id": node_id, "source_url": url, "retrieved_at": retrieved, "status": "provider_response_received", "reason": None, "provider_industry": info.get("industry"), "provider_sector": info.get("sector"), "provider_website": info.get("website"), "fiscal_year_end": fiscal_date, "provider_fields": {key: info.get(key) for key in retained_fields}, "fx_capture": {"rate": fx, "as_of_date": fx_as_of, "retrieved_at": fx_time, "source_url": fx_url}}
        return attempt, rows
    attempts, observations = [], []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for attempt, rows in pool.map(fetch, companies):
            attempts.append(attempt); observations.extend(rows)
            print(f"{attempt['node_id']}: {attempt['status']}", flush=True)
    result = archive_captures({"schema_version": 1, "universe_snapshot_date": universe.get("snapshot_date", "2026-08-09"), "acquired_at": _now(), "attempts": sorted(attempts, key=lambda x:x["node_id"]), "observations": sorted(observations,key=lambda x:(x["node_id"],x["metric"])), "sources": []})
    Path(input_path).parent.mkdir(parents=True, exist_ok=True)
    Path(input_path).write_text(json.dumps(result, indent=2, sort_keys=True, ensure_ascii=False)+"\n",encoding="utf-8")
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    parser.add_argument("--output-dir", type=Path)
    parser.add_argument("--acquire", action="store_true")
    args = parser.parse_args()
    if args.acquire:
        acquire(args.input)
    elif args.output_dir:
        generate_fundamentals(args.output_dir, args.input)
    else:
        parser.error("Use --acquire to write inputs, or specify --output-dir for offline publication")

if __name__ == "__main__":
    main()
