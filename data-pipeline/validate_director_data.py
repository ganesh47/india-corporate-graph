#!/usr/bin/env python3
"""Validate checked-in director Parquets and their derived graph rows."""
from __future__ import annotations

import argparse
from pathlib import Path

import pandas as pd

from publish_directors import DEFAULT_INPUT, DEFAULT_OUTPUT, SCHEMAS, validation_errors


def validate(output_dir: Path, require_complete: bool) -> None:
    frames: dict[str, pd.DataFrame] = {}
    problems: list[str] = []
    for name, columns in SCHEMAS.items():
        path = output_dir / f"{name}.parquet"
        if not path.exists():
            problems.append(f"missing {path.name}")
            continue
        frame = pd.read_parquet(path)
        if list(frame.columns) != columns:
            problems.append(f"{path.name} columns differ: expected {columns}, got {list(frame.columns)}")
        frames[name] = frame
    if len(frames) == len(SCHEMAS):
        problems.extend(validation_errors(frames, require_complete=require_complete))

    nodes_path, edges_path = output_dir / "nodes.parquet", output_dir / "edges.parquet"
    if nodes_path.exists() and edges_path.exists():
        nodes, edges = pd.read_parquet(nodes_path), pd.read_parquet(edges_path)
        if nodes.node_id.isna().any() or nodes.node_id.duplicated().any():
            problems.append("nodes.parquet has null or duplicate node_id")
        if edges.edge_id.isna().any() or edges.edge_id.duplicated().any():
            problems.append("edges.parquet has null or duplicate edge_id")
        dangling = set(edges.source_id).union(edges.target_id) - set(nodes.node_id)
        if dangling: problems.append(f"graph has dangling endpoints: {sorted(dangling)}")
    else:
        problems.append("nodes.parquet or edges.parquet is missing")

    if problems:
        raise SystemExit("Director data validation failed:\n- " + "\n- ".join(problems))
    print("Director data validation passed.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--require-complete", action="store_true")
    parser.add_argument("--require-complete-if-reviewed", action="store_true")
    args = parser.parse_args()
    require_complete = args.require_complete or (args.require_complete_if_reviewed and DEFAULT_INPUT.exists())
    validate(args.output_dir, require_complete)


if __name__ == "__main__":
    main()
