"""Deterministic coverage and reachability for the actual published topology."""
import json
from collections import Counter
from pathlib import Path

import networkx as nx
import pandas as pd

from graph_utils import topology


def reachability(nodes, edges, company_ids):
    graph = topology(nodes, edges)
    companies = sorted(set(company_ids))
    targets = set(companies)
    distances = Counter()
    for company in companies:
        for other, hops in nx.single_source_shortest_path_length(graph, company).items():
            if other in targets and other > company:
                distances[hops] += 1
    component_sizes = sorted((len(targets.intersection(component)) for component in nx.connected_components(graph)), reverse=True)
    component_sizes = [size for size in component_sizes if size]
    possible = len(companies) * (len(companies) - 1) // 2
    connected = sum(distances.values())
    return {
        "company_count": len(companies), "possible_company_pairs": possible,
        "connected_company_pairs": connected,
        "connected_pair_pct": round(100 * connected / possible, 4) if possible else 0,
        "company_pairs_within_six_structural_hops": sum(count for hops, count in distances.items() if hops <= 6),
        "shortest_hop_distribution": {str(hops): distances[hops] for hops in sorted(distances)},
        "largest_component_company_count": component_sizes[0] if component_sizes else 0,
        "single_company_components": component_sizes.count(1),
        "company_component_sizes": component_sizes,
    }


def write_coverage_report(output_dir):
    output = Path(output_dir)
    nodes = pd.read_parquet(output / "nodes.parquet")
    edges = pd.read_parquet(output / "edges.parquet")
    universe = pd.read_parquet(output / "company_universe.parquet")
    directors = pd.read_parquet(output / "directors.parquet")
    appointments = pd.read_parquet(output / "board_appointments.parquet")
    sources = pd.read_parquet(output / "director_sources.parquet")
    financial = pd.read_parquet(output / "financial_observations.parquet")
    target = universe[universe.in_nifty100]
    current = appointments[(appointments.appointment_status == "current") & appointments.company_key.isin(target.company_key)]
    joined = current.merge(directors[["director_key", "din", "is_provisional"]], on="director_key", validate="many_to_one")
    active_sources = target.merge(sources, on="source_id", suffixes=("", "_source"), validate="many_to_one")
    observations = {}
    for metric, rows in financial.groupby("metric", sort=True):
        observations[metric] = {
            "available_company_count": int(rows.value.notna().sum()),
            "attempted_company_count": int((rows.value_status != "not_attempted").sum()),
            "unknown_measure_period_count": int((rows.value.notna() & rows.period_end_date.isna() & rows.as_of_date.isna()).sum()),
            "status_counts": rows.value_status.value_counts().sort_index().to_dict(),
        }
    report = {
        "schema_version": 1, "universe_snapshot_date": str(target.snapshot_date.iloc[0]),
        "interpretation": "Current board links mean current in the cited roster. Dated fallback rosters do not establish membership at the cutoff. Reachability is structural connectivity, not ownership or influence proof; absent links may reflect incomplete evidence.",
        "target_company_count": len(target),
        "board_coverage_status_counts": target.coverage_status.value_counts().sort_index().to_dict(),
        "current_in_source_appointment_count": len(current),
        "DIN_resolved_current_appointment_count": int((~joined.is_provisional).sum()),
        "provisional_identity_count": int(directors.is_provisional.sum()),
        "active_board_source_count": len(active_sources),
        "active_board_source_raw_document_hash_count": int(active_sources.document_sha256.notna().sum()),
        "active_board_source_period_unknown_count": int(active_sources.period_end_date.isna().sum()),
        "active_board_source_period_counts": active_sources.period_end_date.fillna("Unknown").value_counts().sort_index().to_dict(),
        "committee_membership_count": len(pd.read_parquet(output / "board_committees.parquet")),
        "financial_field_coverage": observations,
        "board_reachability": reachability(nodes, edges[edges.edge_type == "board_member"], target.node_id),
        "combined_reachability": reachability(nodes, edges, target.node_id),
    }
    # Input provenance is provided separately by data_manifest; this report is
    # derived only from the staged published tables.
    (output / "data_coverage.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    return report
