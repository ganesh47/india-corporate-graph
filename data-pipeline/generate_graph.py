#!/usr/bin/env python3
"""Offline, deterministic publication from reviewed inputs into a validated stage.

Live acquisition is separate and never writes to public/data. Pass --output-dir
to rebuild into a review directory. No existing data is changed on build failure.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import shutil
import tempfile
from pathlib import Path
import pandas as pd
import pyarrow
import networkx

ROOT = Path(__file__).resolve().parent
DEFAULT_OUTPUT = ROOT.parent / "public/data"


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def artifact_hashes(output: Path) -> dict[str, str]:
    return {path.name: digest(path) for path in sorted(output.iterdir()) if path.is_file()}


def write_manifest(output: Path, financial_input: Path | None = None) -> dict:
    director = json.loads((output / "director_review_report.json").read_text())
    corporate = json.loads((output / "corporate_review_report.json").read_text())
    inputs = {str(path.relative_to(ROOT)): digest(path) for path in sorted((ROOT / "research").rglob("*")) if path.is_file() and path.suffix in {".json", ".txt", ".csv", ".pdf"}}
    artifact_rows = {}
    for path in sorted(output.iterdir()):
        if path.is_file() and path.name != "data_manifest.json":
            artifact_rows[path.name] = {"sha256": digest(path), "row_count": len(pd.read_parquet(path)) if path.suffix == ".parquet" else None}
    manifest = {"schema_version": 2, "universe_snapshot_date": director["snapshot_date"], "board_snapshot_date": director["snapshot_date"], "publication_mode": "reviewed_offline", "graph_weight_semantics": "unweighted structural topology; financial percentages are fact values", "community_algorithm": "networkx_louvain_unweighted_seed_42", "input_hashes": inputs, "artifacts": artifact_rows, "runtime_versions": {"pandas": pd.__version__, "pyarrow": pyarrow.__version__, "networkx": networkx.__version__}, "director_coverage": {key: director[key] for key in ["nifty100_company_count", "reviewed_current_count", "reviewed_fallback_count", "research_pending_count", "provisional_identity_count"]}, "corporate_research": {key: corporate[key] for key in ["original_record_count", "underlying_claim_count", "accepted_relationship_count", "ownership_summary_count", "research_outcome_counts"]}}
    active_financial_input = financial_input or ROOT / "research/financial_inputs.json"
    manifest["active_financial_input_sha256"] = digest(active_financial_input)
    manifest["financial_acquisition_attempt_count"] = len(json.loads(active_financial_input.read_text()).get("attempts", []))
    board_review_path = ROOT / "research/board_identity_review.json"
    if board_review_path.exists():
        review = json.loads(board_review_path.read_text())
        (output / "board_identity_review.json").write_text(json.dumps(review, indent=2, sort_keys=True) + "\n")
        manifest["artifacts"]["board_identity_review.json"] = {"sha256": digest(output / "board_identity_review.json"), "row_count": None}
        manifest["board_identity_research"] = {"company_source_attempt_count": len(review.get("company_source_attempts", [])), "content_source_attempt_count": len(review.get("content_source_attempts", [])), "original_provisional_identity_review_count": len(review.get("original_provisional_identity_reviews", [])), "fallback_roster_review_count": len(review.get("original_fallback_roster_reviews", []))}
        for key in ["original_provisional_identity_reviews", "original_fallback_roster_reviews"]:
            manifest["board_identity_research"][key + "_status_counts"] = pd.Series([row["review_status"] for row in review.get(key, [])], dtype="string").value_counts().sort_index().to_dict()
    identity_input = ROOT / "research/identity_resolutions.json"
    manifest["identity_reconciliation_count"] = len(json.loads(identity_input.read_text()).get("resolutions", [])) if identity_input.exists() else 0
    financial = output / "financial_observations.parquet"
    if financial.exists():
        observations = pd.read_parquet(financial)
        manifest["financial_periods"] = {key: sorted(set(observations[key].dropna().astype(str))) for key in ["period_end_date", "as_of_date", "retrieved_at"] if key in observations}
        manifest["financial_coverage"] = {"target_company_count": observations.node_id.nunique(), "observation_count": len(observations), "populated_value_count": int(observations.value.notna().sum()), "missing_value_count": int(observations.value.isna().sum()), "value_status_counts": observations.value_status.value_counts().sort_index().to_dict(), "undisclosed_measure_period_count": int((observations.value.notna() & observations.period_end_date.isna() & observations.as_of_date.isna()).sum())}
        manifest["financial_coverage"]["metrics"] = {metric: {"populated_value_count": int(group.value.notna().sum()), "missing_value_count": int(group.value.isna().sum()), "value_status_counts": group.value_status.value_counts().sort_index().to_dict()} for metric, group in observations.groupby("metric", sort=True)}
    banks = pd.read_parquet(output / "bank_aggregates.parquet")
    universe = pd.read_parquet(output / "company_universe.parquet")
    manifest["bank_coverage"] = {"row_count": len(banks), "target_bank_count": int(banks.node_id.isin(universe[universe.in_nifty100].node_id).sum()), "observation_dates": sorted(set(banks.period_end_date))}
    nodes = pd.read_parquet(output / "nodes.parquet")
    classifications = [json.loads(value) for value in nodes[nodes.node_id.isin(universe[universe.in_nifty100].node_id)].classification_metadata_json]
    manifest["classification_coverage"] = {"sector_verified_count": sum(row.get("sector_status") == "verified" for row in classifications), "group_affiliation_verified_count": sum(row.get("group_status") == "verified" for row in classifications), "group_observation_dates": sorted({row["group_as_of_date"] for row in classifications if row.get("group_status") == "verified"}), "group_semantics": "Documentary business group affiliation; no controlling share or direct ownership implied"}
    (output / "data_manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
    return manifest


def build(output: Path, financial_input: Path | None = None) -> None:
    from generate_nodes import generate_nodes
    from generate_bank_aggregates import generate_bank_aggregates
    from publish_directors import publish as publish_directors, derive_graph
    from publish_corporate import publish as publish_corporate, EDGE_COLUMNS
    from generate_communities import generate_communities
    from generate_metrics import generate_metrics
    from generate_real_fundamentals import generate_fundamentals
    generate_nodes(output)
    pd.DataFrame(columns=EDGE_COLUMNS).to_parquet(output / "edges.parquet", index=False)
    frames = publish_directors(output_dir=output, require_complete=True, derive=False)
    generate_fundamentals(output_dir=output, input_path=financial_input or ROOT / "research/financial_inputs.json")
    generate_bank_aggregates(output)
    publish_corporate(output, financial_input=financial_input)
    derive_graph(frames, output)
    nodes, edges = pd.read_parquet(output / "nodes.parquet"), pd.read_parquet(output / "edges.parquet")
    mapping = generate_communities(nodes, edges, output)
    generate_metrics(nodes, edges, mapping, output)
    from coverage_report import write_coverage_report
    write_coverage_report(output)
    write_manifest(output, financial_input)
    from validate_published_data import validate
    validate(output)


def rebuild(output_dir: Path, financial_input: Path | None = None, compare_with: Path | None = None) -> None:
    output_dir = output_dir.resolve()
    output_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="corporate-graph-build-", dir=output_dir.parent) as temporary:
        stage = Path(temporary)
        build(stage, financial_input)
        if compare_with is not None:
            expected, actual = artifact_hashes(compare_with), artifact_hashes(stage)
            differences = sorted(name for name in set(expected).union(actual) if expected.get(name) != actual.get(name))
            if differences: raise ValueError("Offline rebuild differs from published data: " + ", ".join(differences))
        # Promote a complete validated directory. The previous directory remains
        # available for rollback until the rename has succeeded.
        backup = output_dir.with_name(output_dir.name + ".previous-build")
        if backup.exists(): raise ValueError(f"Remove or inspect existing rollback directory before publication: {backup}")
        if output_dir.exists(): output_dir.rename(backup)
        try:
            stage.rename(output_dir)
        except BaseException:
            if backup.exists(): backup.rename(output_dir)
            raise
        if backup.exists(): shutil.rmtree(backup)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Explicitly select the default network-free rebuild")
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--financial-input", type=Path)
    parser.add_argument("--compare-with", type=Path)
    args = parser.parse_args()
    rebuild(args.output_dir, args.financial_input, args.compare_with)
    print(f"Validated offline publication written to {args.output_dir}")
