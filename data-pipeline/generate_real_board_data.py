#!/usr/bin/env python3
"""
Build director nodes and board_member edges from real, manually-verified
disclosures in research/board_disclosures.json (extracted from each
company's own SEBI LODR Schedule V "Report on Corporate Governance" —
see source_url per company in that file for citations).

This is a curated subset (not exhaustive — see README), added only where
a human verified the extraction against the actual PDF table. Director
identity is keyed by DIN (Director Identification Number), a real,
unique government identifier, so the same person is correctly merged
across companies.

Run from the data-pipeline/ directory:
  python generate_real_board_data.py
"""
import json
import re
from pathlib import Path

import pandas as pd

DATA_DIR = Path(__file__).parent.parent / "public" / "data"
DISCLOSURES_PATH = Path(__file__).parent / "research" / "board_disclosures.json"


def normalize(name: str) -> str:
    name = re.sub(r"\s*\(.*?\)\s*", "", name)  # drop "(MD & CEO)" etc.
    name = name.lower()
    name = re.sub(r"\blimited\b|\bltd\.?\b", "", name)
    name = re.sub(r"[^a-z0-9&]+", "", name)
    return name.strip()


def main() -> None:
    nodes_df = pd.read_parquet(DATA_DIR / "nodes.parquet")
    edges_df = pd.read_parquet(DATA_DIR / "edges.parquet")
    company_rows = nodes_df[nodes_df["node_type"].isin(["company", "bank"])]

    name_to_id = {normalize(row["name"]): row["node_id"] for _, row in company_rows.iterrows()}

    disclosures = json.loads(DISCLOSURES_PATH.read_text())

    director_nodes: dict[str, dict] = {}
    board_edges: list[dict] = []
    unmatched: set[str] = set()

    for company_ticker, info in disclosures.items():
        for d in info["directors"]:
            din = d["din"]
            node_id = f"DIR_{din}"
            if node_id not in director_nodes:
                director_nodes[node_id] = {
                    "node_id": node_id,
                    "node_type": "director",
                    "name": d["name"],
                    "sector": "",
                    "market_cap_cr": 0.0,
                    "exchange": "",
                    "listing_status": "person",
                    "group_name": "",
                    "description": f"DIN {din} — from {company_ticker} Corporate Governance Report ({info['as_of']})",
                }

            # Edge to the disclosing company itself
            board_edges.append({
                "edge_id": f"bm_{din}_{company_ticker}",
                "source_id": node_id,
                "target_id": company_ticker,
                "edge_type": "board_member",
                "weight": 1.0,
                "year": 2025,
                "metadata_json": json.dumps({
                    "din": din, "category": d["category"],
                    "source": info["source_url"], "as_of": info["as_of"],
                }),
            })

            # Edges to other disclosed directorships that match our node set
            for other in d["other_directorships"]:
                key = normalize(other)
                other_id = name_to_id.get(key)
                if other_id and other_id != company_ticker:
                    edge_id = f"bm_{din}_{other_id}"
                    if not any(e["edge_id"] == edge_id for e in board_edges):
                        board_edges.append({
                            "edge_id": edge_id,
                            "source_id": node_id,
                            "target_id": other_id,
                            "edge_type": "board_member",
                            "weight": 1.0,
                            "year": 2025,
                            "metadata_json": json.dumps({
                                "din": din, "category": "Director (per disclosure)",
                                "source": info["source_url"], "as_of": info["as_of"],
                            }),
                        })
                elif not other_id:
                    unmatched.add(other)

    dir_nodes_df = pd.DataFrame(list(director_nodes.values()))
    board_edges_df = pd.DataFrame(board_edges)

    nodes_df = pd.concat([nodes_df, dir_nodes_df], ignore_index=True)
    edges_df = pd.concat([edges_df, board_edges_df], ignore_index=True)

    nodes_df.to_parquet(DATA_DIR / "nodes.parquet", index=False)
    edges_df.to_parquet(DATA_DIR / "edges.parquet", index=False)

    print(f"Added {len(dir_nodes_df)} real director nodes, {len(board_edges_df)} real board_member edges")
    print(f"({len(unmatched)} disclosed directorships fell outside our 83-company node set, skipped)")


if __name__ == "__main__":
    main()
