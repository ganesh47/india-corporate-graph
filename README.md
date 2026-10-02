# India Corporate Graph

An evidence-backed explorer of the pinned Nifty 100 universe, board appointments,
corporate relationships, and separately dated financial observations.

The company universe and board cutoff are **9 August 2026**. A complete roster
means that the cited source contains a complete board; it does not guarantee a
current-quarter source or a resolved DIN for every director. Financial values
have their own observation dates and must not be interpreted as August prices.
Unknown values remain null. Coverage and quarantined claims are published with
the snapshot.

## Run the app

```sh
npm ci
npm run dev
```

DuckDB workers and WASM are bundled in the build. Dataset loading still requires
the Parquet files served under the application's own base URL.

## Validate and rebuild

Use Python 3.12 and the pinned publication dependencies:

```sh
python -m venv .venv
.venv/bin/python -m pip install -r data-pipeline/requirements-ci.txt
PYTHONPATH=data-pipeline .venv/bin/python -m pytest -q data-pipeline/tests
.venv/bin/python data-pipeline/generate_graph.py --offline --output-dir /tmp/icg-snapshot
.venv/bin/python data-pipeline/validate_published_data.py --output-dir /tmp/icg-snapshot
```

Publication uses checked-in research inputs, performs no network requests, and
validates a staged snapshot before replacing the requested output. To verify
that the repository's published data can be reproduced:

```sh
.venv/bin/python data-pipeline/generate_graph.py --offline --output-dir /tmp/icg-reproduced --compare-with public/data
npm test
npm run build
```

Evidence acquisition is separate from publication. A research attempt, a fetched
source, a verified identity, and an observed financial field are separate
coverage measures. An unavailable source cannot establish a fact. Director
names alone cannot establish a shared identity; unresolved identities remain
company scoped. Unverified corporate claims are retained in quarantine and
excluded from graph analytics.

For a new acquisition, install the optional research dependencies and save the
results for review before rebuilding:

```sh
.venv/bin/python -m pip install yfinance requests beautifulsoup4 pypdf fonttools
.venv/bin/python data-pipeline/generate_real_fundamentals.py --acquire
.venv/bin/python data-pipeline/research/acquire_primary.py
.venv/bin/python data-pipeline/research/acquire_primary.py --review-content
```

The source-text review records individual name matches and nearby DIN candidates.
Candidates require manual verification; they do not automatically merge people
or upgrade historical board coverage. Raw working documents stay in the review
cache; the checked-in evidence distinguishes raw-document hashes from derived
observation and reviewed-extract hashes.

Graph edges have unit structural weights. Ownership percentages are typed,
dated evidence attributes, not graph distances. Board and combined graph
metrics have separate scopes. Community sector summaries count companies.

## Deploy

Pushing to `main` runs Python validation, an offline reproducibility check,
frontend regression tests, and the production build before GitHub Pages deploys.
The public app is [India Corporate Graph](https://ganesh47.github.io/india-corporate-graph/).
