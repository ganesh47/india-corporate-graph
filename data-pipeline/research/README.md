# Directors research bundle

`directors_reviewed.json` is the canonical, manually reviewed input for the
director publishing pipeline. It represents a snapshot cut off at
2026-08-09; it is not a live scraper output.

## Universe provenance

The 100 in-scope companies were transcribed from the official Nifty Indices
constituent CSV at
`https://nsearchives.nseindia.com/content/indices/ind_nifty100list.csv`.
The file was retrieved on 2026-08-09, carried an HTTP `Last-Modified` value of
2026-08-08 04:15:03 GMT, and had SHA-256
`1a40e33a0febf458986a178bc76f7b0051f163718f2a8bc11a726ba70a39c0a9`.
The source file itself is not redistributed. Each derived company row records
its source URL, row locator, retrieval time, and the same source hash.

CIN and BSE security code are null until each can be reconciled to an
authoritative corporate/security master. NSE symbol plus ISIN are retained as
the verified crosswalk; missing identifiers are not guessed.

## Board coverage

The reviewed snapshot publishes complete primary-source rosters for all 100
companies: 40 from current issuer pages or current-period filings and 60 from
explicitly labeled fallback sources. These contain 961 appointment observations
and 911 published identities after DIN-based reconciliation and company-scoped
isolation of no-DIN records. No company remains `research_pending`.

The final seven were resolved from issuer leadership pages, official exchange
governance filings, and issuer/exchange annual reports. TMCV and TMPV remain
separate legal-company boards backed by their respective FY2025-26 reports.
JINDALSTEL, MARUTI, and ONGC are explicitly marked fallback because their latest
complete reviewed primary rosters predate the preferred quarter; their dates
are not represented as current-quarter facts.

The 110 predecessor other-directorship mentions remain under
`unresolved_candidates`; they are excluded from appointments and graph edges
until independently verified in the candidate company's own filing. No
committee membership was publishable from the reviewed evidence.

Researchers work in isolated `fragments/rosters_*.json` files. A deterministic
manual rebuild runs `merge_roster_fragments.py`, then `publish_directors.py
--require-complete`, followed by the communities and metrics generators. The
merge replaces each fragment's declared company scope, so rerunning it does not
append duplicate board rows.

## Privacy and review rules

Only board-relevant identity, role, date, and provenance fields are retained.
PAN, birth dates, addresses, contact details, signatures, and remuneration are
out of scope. Valid DINs remain eight-character strings. Missing and dummy DINs
must be represented as company-scoped provisional identities and must never be
merged by name alone.
