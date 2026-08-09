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

Five issuer-hosted disclosures from the predecessor research file were
re-downloaded and hash-checked. They contribute 52 unique DIN-backed director
identities and 52 issuer-board memberships. All five reports predate the
preferred quarter ended 2026-06-30, so their companies remain
`unavailable_exception` and their appointments are marked
`verified_at_source_period_stale_for_snapshot`. The UI must not count them as
complete 2026 boards.

The other 95 companies carry explicit coverage exceptions and no inferred
appointments. The 110 other-directorship mentions in the five reports are
preserved under `unresolved_candidates`; they are excluded from published
appointments and graph edges until verified in the other company's own primary
filing. No committee membership was publishable from the reviewed evidence.

## Privacy and review rules

Only board-relevant identity, role, date, and provenance fields are retained.
PAN, birth dates, addresses, contact details, signatures, and remuneration are
out of scope. Valid DINs remain eight-character strings. Missing and dummy DINs
must be represented as company-scoped provisional identities and must never be
merged by name alone.
