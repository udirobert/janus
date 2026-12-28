# Janus

**Public payments, faced with their contracts. Chicago is the first market — and the proof that the model works.**

Janus is an evidence ledger for public spending. Its first ledger joins two datasets the City of Chicago publishes separately — its **contract register** (189,643 rows) and its **payment record** (498,131 rows). Contracts look forward; payments look back. Janus faces both ways at once.

The headline findings, computed mechanically from the city's own fields:

- **in the dense era (2022–2026), 41.4–46.3% of payment *dollars* every year are direct voucher** — no contract number at all. That is **$21.8 billion since 2022**
- across the whole record, 48.4% of payment rows are marked `DV` — though row counts mix summarized and individual rows, so only dollar shares compare cleanly across eras; 17.8% of all dollars ever traced are DV
- $100.5 billion *is* tied to a contract number found in the register
- only 457 payments cite a contract number missing from the register

**The era break is itself a finding — read it carefully.** The city documents that payment rows older than about two years are summarized into one row per vendor-contract-year, and all of 1996–2002 is rolled into "2002". Row counts are therefore not comparable across eras; dollars are. In dollars, direct vouchers are nearly absent before 2022 and 41–46% of every year since. Whether that reflects payment practice, recording practice, or how summarization treats uncontracted payments, the city's documentation does not say — and neither does Janus.

> **Read this before anything else:** a direct voucher is *not* evidence of impropriety. Small one-off purchases, emergency payments, refunds and delegate-agency pass-throughs are legitimately paid without contracts. Janus shows the shape of the public record. It does not accuse anyone of anything.

### First market, not the whole product

Chicago is currently the only ledger, and Janus does **not** claim multi-city support yet. A market becomes a candidate only when it publishes enough of the evidence chain: an independently inspectable contract register and payment record, a stable join key, bulk/reproducible snapshots under open-data terms, and row- or dataset-level change signals sufficient for publication watching. Launching one then requires its own source adapter, frozen snapshot, mechanical join artifacts, publication watcher, provenance artifact and annotation namespace. The shared watcher isolates active-market identity and source endpoints in `docs/portal.js`. That is the boundary: extensible architecture, no fake coverage claims.

### Second-market adapter evidence — validation only

San Francisco is the first second-market candidate to pass the initial evidence screen. This is **not** explorer coverage, market switching, or a live watcher; Chicago remains the only live ledger. The explorer's **Markets** view now exposes the validation evidence publicly, clearly labeled as adapter evidence rather than market coverage. The initial adapter exists because the source evidence supports it:

- DataSF publishes separate [Supplier Contracts](https://data.sfgov.org/City-Management-and-Ethics/Supplier-Contracts/cqi5-hm2d) and [Vendor Payments (Vouchers)](https://data.sfgov.org/City-Management-and-Ethics/Vendor-Payments-Vouchers-/n9pm-xkyq) datasets, with a shared contract key and explicit `Direct Payments` payment-path semantics.
- In the adapter's FY2027 validation slice — 248,223 voucher accounting distribution lines totaling about **$8.548B** — 111,291 lines / about **$3.828B** carry a contract key. Of that contract-keyed activity, **99.7008% of rows and 99.8981% of dollars** match a Supplier Contracts register key.
- The slice partitions mechanically into register-matched contract lines (**110,958 / $3.824B**), contract keys missing from the register (**333 / $3.9M**), explicit direct payments (**78,041 / $4.532B**), and other uncontracted purchase-order lines (**58,891 / $188.5M**). Direct payment is a source-system path, not an accusation; debt service, benefits, intergovernmental payments and refunds can legitimately use it.
- San Francisco cannot reuse Chicago's row-watermark watcher. DataSF republishes the payment extract as a full replacement: when validated, all **8,301,926** payment rows had one identical Socrata created/updated timestamp. The adapter therefore uses immutable compressed snapshots, canonical row multiset digests and multiset diffs. Socrata row IDs are publication-local provenance, not stable identity.

The checkable evidence artifact is [`docs/data/markets/san-francisco/validation.json`](docs/data/markets/san-francisco/validation.json). The adapter code is deliberately isolated in `pipeline/pull_san_francisco.py`, `pipeline/validate_san_francisco.py`, `pipeline/diff_san_francisco.py` and `pipeline/markets/san_francisco.py`; `pipeline/check.py` now verifies the frozen slice, join partitions, canonical digests and snapshot-diff semantics offline. Before any future activation, Convex publication batches and annotations still need explicit market namespacing.

To reproduce the validation slice (about 13MB compressed locally, ignored by git):

```bash
python3 pipeline/pull_san_francisco.py --fiscal-year 2027
python3 pipeline/validate_san_francisco.py --fiscal-year 2027
python3 pipeline/check.py
```

## Live explorer

**https://udirobert.github.io/janus/** — a static mirror that stays complete on its own (all ledger totals precomputed, no tracking), plus a live Convex layer doing the things a static site cannot: watching the city portal on a schedule, explaining what each republication changed, and carrying moderated reader notes. Every live feature degrades silently — without the deployment, the mirror still works.

Views: overview with year-by-year contracted/uncontracted shape · markets evidence showing Chicago's live ledger beside San Francisco's validated adapter slice · uncontracted-spend leaderboards · vendor explorer showing each vendor's two faces (signed award-plus-modification rollups vs. payments received) · department breakdown · revision-zero initial-awards feed · full method page.

### Week 2 live proof

![Janus first viewport showing the Chicago finding, live proof and San Francisco expansion evidence](docs/images/janus-week2-live-proof.png)

The production watcher has already caught its first post-snapshot republication. Chicago's payments dataset added a batch of **238 created/revised rows totaling $42,995,399.69**. All 238 were newly published rows; none were revisions to rows already exposed in the interval. **237 rows / $42,964,352.09** were marked `DV` — 99.6% of rows and 99.93% of gross batch dollars.

Whole-portal movement over the same interval was only **+237 rows / +$42,964,352.09**. Because the batch contains no revised rows, the arithmetic implies **exactly one removed row with a signed amount of $31,047.60**. The portal does not expose that removed counterpart row-by-row. Janus therefore shows the accounting bridge rather than pretending gross publication activity and net movement are the same fact.

A second production batch on 2026-12-22 shows that this is repeat watching rather than a one-off demo: **254 gross rows / $40,440,197.10** were created or revised, while net portal movement was **+202 rows / +$28,166,892.12**. Because that batch also contains no revisions, the bridge mechanically implies **52 removed rows with a signed amount of $12,273,304.98** in total. Janus displays the bridge and source-linked non-DV evidence but does not pair those removals with replacement candidates; the artifact below covers only the narrower first-batch voucher case.

The one visible non-`DV` row in the batch is inspectable in Chicago's own API: **$31,047.60 to IDEXX DISTRIBUTION, INC**, voucher `PVCI26CI304509`, contract `41299`, Department of Water Management — [open the source row](https://data.cityofchicago.org/resource/s4vu-giwb.json?%24select=%3Aid%2C%3Acreated_at%2C%3Aupdated_at%2Cvoucher_number%2Camount%2Ccheck_date%2Cdepartment_name%2Ccontract_number%2Cvendor_name&%24where=%3Aid%3D%27row-epid_vuif_yqv4%27&%24limit=1) or [query the batch's non-DV rows](https://data.cityofchicago.org/resource/s4vu-giwb.json?%24select=%3Aid%2C%3Acreated_at%2C%3Aupdated_at%2Cvoucher_number%2Camount%2Ccheck_date%2Cdepartment_name%2Ccontract_number%2Cvendor_name&%24where=%3Aupdated_at+%3E+%272026-12-21T02%3A04%3A12.000Z%27+AND+%3Aupdated_at+%3C%3D+%272026-12-21T09%3A31%3A36.595Z%27+AND+%28contract_number+%21%3D+%27DV%27+OR+contract_number+IS+NULL%29&%24order=%3Aupdated_at+ASC&%24limit=5000). The frozen snapshot contains **exactly one row with that voucher**, at snapshot line 496,238, and its amount, check date, department, contract and vendor all match exactly; exactly one row with that voucher was live when the artifact was generated. Because the batch arithmetic independently implies one removed row with the same signed amount, this is a strong **replacement candidate**: the same logical voucher appears to have been removed and republished under a new Socrata row ID. Socrata exposes no deletion log, so Janus still labels it as a candidate rather than a proven pairing. The checkable artifact is [`docs/data/publication-replacements.json`](docs/data/publication-replacements.json), generated by `pipeline/publication_replacement_evidence.py`. This is evidence handling, not an accusation.

### Reader notes — moderated, realtime

Any reader can attach a **context**, **correction** or **question** note to a vendor entry, with an optional evidence/source reference (a URL, dataset row, statute or document). Nothing becomes public until a moderator approves it in the review console — visibility is the moderation wall, so no accounts are needed. Approved notes appear in every open browser without a refresh. The overview carries the latest approved notes ledger-wide and a public moderation ledger — decision counts and recent decision metadata, never rejected text — while vendor rows in the explorer are badged with their published-note counts. This is the layer a purely static site cannot have, and it is why the ledger runs on Convex rather than GitHub Pages alone.

## Reproduce every number

Zero-dependency Python 3.10+:

```bash
python3 pipeline/pull.py contracts    # ~55MB CSV snapshot from Socrata
python3 pipeline/pull.py payments     # ~75MB CSV snapshot from Socrata
python3 pipeline/build.py             # normalize + join + aggregate -> docs/data/*.json
python3 -m http.server -d docs 8080   # browse locally at localhost:8080
```

Data sources (free, no key, City of Chicago Socrata API):

- Contracts: `data.cityofchicago.org` dataset [`rsxa-ify5`](https://data.cityofchicago.org/resource/rsxa-ify5.json) — updated daily
- Payments: dataset [`s4vu-giwb`](https://data.cityofchicago.org/resource/s4vu-giwb.json) — updated daily

## Source watch (freshness monitor)

The overview has a **Source watch** panel: it compares the two live Chicago datasets against the snapshot this ledger was built from (row counts + dataset update timestamps), so a reader can see whether the source has moved since the published figures were computed. It never overwrites the static figures — the frozen ledger and the live portal delta are labeled as different things.

- **Static (default):** press *Check now* and the page reads the city's public Socrata API once, directly from your browser. Nothing leaves the page until you press it; no account, no tracking.
- **Shared feed (optional):** the repo includes a small Convex backend (`convex/`) that runs the same read on a 6-hour cron and a globally throttled *Check now* (one request per 5 minutes across all visitors). To enable it, deploy `convex/` to your own Convex deployment and set `<meta name="janus-convex-url" content="https://YOUR-DEPLOYMENT.convex.cloud">` in `docs/index.html`. When unset, no Convex code or SDK loads.
- **Publication diffs:** when the payments dataset passes the stored watermark, the backend reads Socrata's row-level `:created_at` / `:updated_at` system fields and stores a compact batch summary: rows created or revised, gross dollars, new-vs-revised split, direct-voucher and non-DV counts and dollars, net portal row/dollar movement, chronological samples, up to six non-DV evidence rows, and up to 100 source row IDs. It does **not** mirror the payment dataset into Convex. Gross activity and net movement are shown as an explicit accounting bridge; when there are no revisions in a batch, the bridge can mechanically infer the count and signed dollar total of removed rows without identifying them. Batch links and every provenance row ID open the corresponding Socrata query at the city source.
- **Documentation diffs:** on every check the shared watcher also compares the datasets' own documentation — the description (where the methodology text lives), column definitions, tags and publisher custom fields — and stores an append-only baseline-plus-diff record. Volatile operational fields are excluded because the row-count watch owns those; identical documentation stores nothing. If Chicago edits the methodology text or redefines a column, readers see an exact before/after diff in the Documentation watch panel rather than a silent reinterpretation of the record.
- **Sentry monitoring (optional):** if `SENTRY_DSN` is set as an environment variable on the Convex deployment, a failed check posts one sanitized error event ("Chicago source check failed") to Sentry and the first success after it posts one info event ("Chicago source check recovered") — no request data, no DSN in the client, no user data. Failure events carry only a static subsystem tag and failure kind (`metadata-read`, `diff-read`, `diff-inconsistent`, or `diff-invariant`) so operational failures can be separated without exposing URLs or data. Quiet checks send nothing. If `SENTRY_CRON_SLUG` is also set, cron-originated executions additionally post Sentry Crons check-ins: `in_progress` at start, then `ok` or `error` with duration. Those check-ins declaratively upsert a six-hour interval monitor with a 30-minute grace period, 10-minute maximum runtime, and one-shot failure/recovery thresholds; `SENTRY_ENVIRONMENT` selects the environment and defaults to `production`. Visitor-requested checks are not counted as cron executions. If the cron fires inside the shared portal-read cooldown, a short successful check-in proves scheduler liveness without pretending a new source read happened. No SDK is used; unset values disable reporting.
- **Local run / checks:** `npm install && npm test` (vitest + convex-test, fully in-memory), `npm run typecheck`, `python3 pipeline/check.py`. Serve the site with `python3 -m http.server -d docs 8080`. No deployment is required for any of this.

## How Fireworks Nexus was used

1. **Coding harness**: the verification tooling (`pipeline/check.py`) was written in-window by a Nexus-connected coding agent (Claude Code routed through Fireworks), invoked non-interactively against this repo; the session usage is visible in the Nexus dashboard (see the private submission screenshots). The remaining pipeline/frontend code was written by a different coding agent (Devin) in the same window — disclosed here rather than implied.
2. **In-product advisory layer**: `pipeline/advisory.py` and `pipeline/advisory_topup.py` send *already-computed deterministic aggregates* to Nexus (`model: auto`, `x-nexus-providers: fireworks`, served by `deepseek-v4p1-flash-1214-ultrafast` on this account) and store short plain-language readings for the overview and top vendors. Every such passage is labeled **advisory — model-generated, not evidence** in the UI. The model interprets numbers; it never measures, and it is structurally incapable of changing a single figure. Per-call receipts (served model, tokens, cost) are in `data/advisory_receipts.json`.

## Integrity rules

- Integer scaled-money arithmetic throughout; Chicago uses cents, while the San Francisco adapter uses exact ten-thousandth-dollar units because that source contains four-decimal voucher amounts. No floats in money math.
- Every payment is classified by exactly one join method, and the method breakdown is published: `contract_number_exact` / `direct_voucher` / `unmatched_number`.
- Bare-year check dates (`"2009"`) are year-precision forever. They are never assigned a fake day.
- Unmatched contract numbers are counted and displayed, never silently dropped into either face.
- Chicago's contract register mixes original awards and signed modification rows. Vendor-facing award totals are signed sums across all visible rows for the contract number; negative modifications reduce them. Those totals are visible rollups, not guaranteed contract ceilings. The awards feed uses revision-zero initial rows only, so modifications are not mislabeled as new awards.
- Vendor normalization (case/punctuation/corporate suffixes) is documented, approximate, and labeled as such wherever shown.
- Contracted-vs-uncontracted is always shown as both a transaction share and a dollar share — they tell different stories and both are true.

## Prior work disclosure

Janus reuses the *design discipline* of the author's earlier civic-transparency project (Civicord: append-only evidence records, source-row provenance, measured-vs-labeled distinction) but copies no code. The datasets, domain, problem model, join logic and product surfaces are new, built entirely within the hackathon window.

## What this is not

Not an accusation engine. Not a corruption detector. Not a complete picture of city finance — it covers the two datasets above and nothing else. If you want the accuse-anything version, build it yourself on another dataset; this one is for reading the record carefully.

## License

MIT (code). City of Chicago data used under its open-data terms.
