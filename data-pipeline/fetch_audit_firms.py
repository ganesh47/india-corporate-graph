"""Retired hardcoded auditor/network mapper.

Exact legal firms, periods and source passages are reviewed in corporate inputs.
Unsupported legacy network assignments are preserved in the audit quarantine.
"""

def assign_auditor(*args, **kwargs):
    raise RuntimeError("Legacy auditor assignment is retired; use reviewed corporate facts with exact legal firms and dated primary evidence.")

def build_audit_data(*args, **kwargs):
    return assign_auditor()

if __name__ == "__main__":
    raise SystemExit("Retired writer: use generate_graph.py --offline --output-dir STAGE.")
