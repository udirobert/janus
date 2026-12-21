# Janus

**Every dollar Chicago pays out, tied to the contract behind it — and the 41–46% of payment dollars since 2022 that carry no contract at all.**

Janus joins two datasets the City of Chicago publishes separately — its **contract register** (189,643 rows) and its **payment record** (498,131 rows) — into one public evidence ledger. Contracts look forward; payments look back. Janus faces both ways at once.

The headline findings, computed mechanically from the city's own fields:

- **in the dense era (2022–2026), 41.4–46.3% of payment *dollars* every year are direct voucher** — no contract number at all. That is **$21.8 billion since 2022**
- across the whole record, 48.4% of payment rows are marked `DV` — though row counts mix summarized and individual rows, so only dollar shares compare cleanly across eras; 17.8% of all dollars ever traced are DV
- $100.5 billion *is* tied to a contract number found in the register
- only 457 payments cite a contract number missing from the register

**The era break is itself a finding — read it carefully.** The city documents that payment rows older than about two years are summarized into one row per vendor-contract-year, and all of 1996–2002 is rolled into "2002". Row counts are therefore not comparable across eras; dollars are. In dollars, direct vouchers are nearly absent before 2022 and 41–46% of every year since. Whether that reflects payment practice, recording practice, or how summarization treats uncontracted payments, the city's documentation does not say — and neither does Janus.

> **Read this before anything else:** a direct voucher is *not* evidence of impropriety. Small one-off purchases, emergency payments, refunds and delegate-agency pass-throughs are legitimately paid without contracts. Janus shows the shape of the public record. It does not accuse anyone of anything.

## Live explorer

**https://udirobert.github.io/janus/** — a static mirror that stays complete on its own (all ledger totals precomputed, no tracking), plus a live Convex layer doing the things a static site cannot: watching the city portal on a schedule, explaining what each republication changed, and carrying moderated reader notes. Every live feature degrades silently — without the deployment, the mirror still works.

Views: overview with year-by-year contracted/uncontracted shape · uncontracted-spend leaderboards · vendor explorer showing each vendor's two faces (contracts awarded vs. payments received) · department breakdown · recent awards feed · full method page.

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
- **Publication diffs:** when the payments dataset passes the stored watermark, the backend reads Socrata's row-level `:created_at` / `:updated_at` system fields and stores a compact batch summary: rows created or revised, gross dollars, new-vs-revised split, direct-voucher count and dollars, net portal row/dollar movement, sample rows, and up to 100 source row IDs. It does **not** mirror the payment dataset into Convex. Gross activity and net movement are shown separately; when they differ, that gap is the visible trace of replacements or removals the portal does not expose row-by-row.
- **Error reporting (optional):** if `SENTRY_DSN` is set as an environment variable on the Convex deployment, a failed scheduled check posts one sanitized error event ("Chicago source check failed") to Sentry and the first success after it posts one info event ("Chicago source check recovered") — no request data, no DSN in the client, no user data. Quiet checks send nothing. Unset = disabled.
- **Local run / checks:** `npm install && npm test` (vitest + convex-test, fully in-memory), `npm run typecheck`, `python3 pipeline/check.py`. Serve the site with `python3 -m http.server -d docs 8080`. No deployment is required for any of this.

## How Fireworks Nexus was used

1. **Coding harness**: the verification tooling (`pipeline/check.py`) was written in-window by a Nexus-connected coding agent (Claude Code routed through Fireworks), invoked non-interactively against this repo; the session usage is visible in the Nexus dashboard (see the private submission screenshots). The remaining pipeline/frontend code was written by a different coding agent (Devin) in the same window — disclosed here rather than implied.
2. **In-product advisory layer**: `pipeline/advisory.py` and `pipeline/advisory_topup.py` send *already-computed deterministic aggregates* to Nexus (`model: auto`, `x-nexus-providers: fireworks`, served by `deepseek-v4p1-flash-1214-ultrafast` on this account) and store short plain-language readings for the overview and top vendors. Every such passage is labeled **advisory — model-generated, not evidence** in the UI. The model interprets numbers; it never measures, and it is structurally incapable of changing a single figure. Per-call receipts (served model, tokens, cost) are in `data/advisory_receipts.json`.

## Integrity rules

- Integer-cent arithmetic throughout; no floats in money math.
- Every payment is classified by exactly one join method, and the method breakdown is published: `contract_number_exact` / `direct_voucher` / `unmatched_number`.
- Bare-year check dates (`"2009"`) are year-precision forever. They are never assigned a fake day.
- Unmatched contract numbers are counted and displayed, never silently dropped into either face.
- Vendor normalization (case/punctuation/corporate suffixes) is documented, approximate, and labeled as such wherever shown.
- Contracted-vs-uncontracted is always shown as both a transaction share and a dollar share — they tell different stories and both are true.

## Prior work disclosure

Janus reuses the *design discipline* of the author's earlier civic-transparency project (Civicord: append-only evidence records, source-row provenance, measured-vs-labeled distinction) but copies no code. The datasets, domain, problem model, join logic and product surfaces are new, built entirely within the hackathon window.

## What this is not

Not an accusation engine. Not a corruption detector. Not a complete picture of city finance — it covers the two datasets above and nothing else. If you want the accuse-anything version, build it yourself on another dataset; this one is for reading the record carefully.

## License

MIT (code). City of Chicago data used under its open-data terms.
