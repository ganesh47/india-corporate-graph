#!/usr/bin/env python3
"""Publish reviewed bank summaries offline, preserving accounting bases and dates."""
from pathlib import Path
import json
import math
from datetime import date
import pandas as pd

ROOT = Path(__file__).resolve().parent
DATA_DIR = ROOT.parent / "public/data"
DEFAULT_INPUT = ROOT / "research/bank_inputs.json"


def generate_bank_aggregates(output_dir: str | Path = DATA_DIR, input_path: str | Path = DEFAULT_INPUT) -> pd.DataFrame:
    records = json.loads(Path(input_path).read_text())["banks"]
    rows = []
    for record in records:
        required = ["node_id", "source_url", "period_end_date", "advances_basis", "evidence_locator", "source_id"]
        if any(not record.get(field) for field in required):
            raise ValueError(f"Incomplete bank evidence: {record.get('node_id')}")
        if not record["source_url"].startswith("https://"):
            raise ValueError("Bank sources must use HTTPS")
        date.fromisoformat(record["period_end_date"])
        if record.get("currency") != "INR":
            raise ValueError("Bank summaries require verified INR currency")
        values = [float(record[field]) for field in ["advances_cr", "gross_npa_pct", "net_npa_pct"]]
        if not all(math.isfinite(value) for value in values) or values[0] <= 0 or any(not 0 <= value <= 100 for value in values[1:]) or values[2] > values[1]:
            raise ValueError(f"Invalid bank financial value: {record['node_id']}")
        metadata = {key: record.get(key) for key in ["reviewed_at", "review_status", "archive_status", "source_content_sha256", "corroborating_source_urls"]}
        rows.append({key: record[key] for key in ["node_id", "advances_cr", "gross_npa_pct", "net_npa_pct", "source_url", "period_end_date", "currency", "advances_basis", "evidence_locator", "source_id"]} | {
            "as_of": record["period_end_date"],
            "metadata_json": json.dumps(metadata, sort_keys=True),
        })
    frame = pd.DataFrame(rows).sort_values("node_id", kind="stable").reset_index(drop=True)
    if frame.node_id.duplicated().any():
        raise ValueError("Duplicate bank summaries")
    for field in ["advances_cr", "gross_npa_pct", "net_npa_pct"]:
        frame[field] = frame[field].astype("float64")
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    frame.to_parquet(output_dir / "bank_aggregates.parquet", index=False)
    print(f"bank_aggregates.parquet: {len(frame)} dated bank summaries")
    return frame


if __name__ == "__main__":
    generate_bank_aggregates()
