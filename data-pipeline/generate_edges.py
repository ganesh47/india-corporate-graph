"""Retired legacy subsidiary writer.

Original hardcoded pairs and invented annual series are preserved in
research/legacy_corporate_claims.json. Publication requires reviewed evidence.
"""

def build_subsidiary_edges():
    raise RuntimeError("Legacy subsidiary generation is retired. Review dated primary evidence and use generate_graph.py --offline --output-dir STAGE.")

def generate_edges(*args, **kwargs):
    return build_subsidiary_edges()

if __name__ == "__main__":
    raise SystemExit("Retired writer: use generate_graph.py --offline --output-dir STAGE.")
