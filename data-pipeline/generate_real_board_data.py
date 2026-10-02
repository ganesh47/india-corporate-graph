"""Retired name-only board appender.

Company rosters and DIN identities require review in directors_reviewed.json.
Appending guessed cross-directorships to the public graph is disabled.
"""

def main():
    raise RuntimeError("Legacy board appending is retired. Use publish_directors.py or generate_graph.py with reviewed research and an explicit staging output directory.")

if __name__ == "__main__":
    raise SystemExit("Retired writer: use generate_graph.py --offline --output-dir STAGE.")
