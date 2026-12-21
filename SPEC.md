# Janus — Fireworks Ultra-fast Buildathon entry


> **Status note (2026-12-21):** this spec was written for the Fireworks Ultra-fast Buildathon. The project was ultimately entered in **Build Break** instead — see `BUILD_BREAK.md` for the decision and `hackathon.md` for the live build log. The product design below remains accurate.

Name: **Janus** — contracts look forward, payments look back; one gaze joining both. Concept: *Every dollar Chicago
pays out, tied to the contract it came from — and the half that isn't.*

- Event: Fireworks Ultra-fast Buildathon, Dec 14–20 2026, submissions due
  Mon Dec 21 04:59 UTC (corrected)
- Track: **Indie** (public-goods/observatory framing) — revisit if we pitch a
  newsroom/civic-tech customer and want Startup
- Status: BUILT in-window on Dec 21 (compressed final-day build); spec below is the original plan. Build must happen through Nexus-connected agents
  (`nexus claude` / `nexus codex` / `nexus opencode`) — this repo's code is
  the submission, so Nexus usage must map to it.

## Why this project (decision record)

Chosen from `~/Dev` candidates (see session notes): civicord's architecture is
region-agnostic and its evidence/diff/ledger core is reusable, but a straight
port would read as derivative. This keeps the machinery and changes the
question: civicord answers *"what did they publish, and what changed?"*;
Janus answers *"who got paid, under what contract, and what isn't
tied to any contract at all?"*

The differentiator found in data research (2026-12-16): ~51% of Chicago
payments carry `contract_number = "DV"` (direct voucher — no contract
behind them). That is the headline, not a data bug.

## Compliance map (Ultra-fast Buildathon rules)

| Rule | How we satisfy it |
|---|---|
| New project started in build week | This repo is created Dec 16–20; all code written in-window via Nexus |
| Prior work disclosed | README states: reuses civicord's *patterns* (evidence records, append-only ledger, diff detection) — no civicord code is copied; dataset, problem model, surfaces are new |
| Nexus does meaningful work | All feature code written via Nexus-connected agent; per-builder dashboard screenshots saved |
| Submission materials | Public GitHub repo + HackerSquad entry + demo video (problem → walkthrough → live run → "favorite Nexus feature") + private usage proof |
| Links stay live | Deploy early (static/Netlify or Fly) and keep the submitted version stable through judging |

## Data sources (verified 2026-12-16)

Both on `data.cityofchicago.org` (Socrata, free, no key, JSON API):

- **Contracts** — dataset `rsxa-ify5`, ~189,510 rows, updated daily
  (rowsUpdatedAt 2026-12-15). Fields: `purchase_order_contract_number`,
  `revision_number`, `specification_number`, `contract_type`,
  `procurement_type`, `award_amount`, `vendor_name`, `vendor_id`,
  `department`, `start_date`, `end_date`, `approval_date`, `contract_pdf`.
  Approval dates 1993 → present. Revisions are separate rows → amendments
  are first-class.
- **Payments** — dataset `s4vu-giwb`, ~495,670 rows, updated daily.
  Fields: `voucher_number`, `amount`, `check_date` (TEXT — mixed formats:
  `"2024"`, `"06/16/2026"`, `"01/02/2024"`), `department_name`,
  `contract_number`, `vendor_name`.

### Join & normalization findings (pressure-tested)

- `payments.contract_number` → `contracts.purchase_order_contract_number`
  resolves (one contract number → multiple revision rows). Verified on
  samples; ~49% of payments have a real contract number, ~51% are `"DV"`.
- `check_date` needs a parser: bare years, MM/DD/YYYY, and ambiguous
  MM/DD vs DD/MM — treat bare 4-digit years as year-only precision.
- Vendor names differ in casing/punctuation between datasets → normalize
  (uppercase, strip suffixes like INC/LLC/LP) + fuzzy fallback.
- Non-`"DV"` non-numeric contract numbers exist (`T27639`, `D6952900712`) —
  canonicalize, don't drop.

## Architecture

Reuse civicord's *design*, not its code:

```
janus/
  ingest/            # Socrata pollers (contracts, payments); incremental by
                     # approval_date / check_date; raw JSONL snapshots kept
  normalize/         # date parser, vendor canonicalizer, contract-number
                     # canonicalizer — every transform logged with source row
  ledger/            # append-only SQLite event log: contract_awarded,
                     # contract_revised, payment_made, payment_uncontracted
  join/              # contract ↔ payment matching with confidence + method
                     # recorded (contract_number exact | vendor+dept fuzzy)
  evidence/          # every displayed fact → (source dataset, row id,
                     # retrieved_at, raw payload pointer)
  api/               # read-only JSON endpoints (vendor page, feed, stats)
  web/               # static site: new-awards feed, vendor explorer,
                     # "uncontracted spend" view, dept leaderboard
  tests/             # fixtures = real sampled rows (anonymization n/a —
                     # public data); join-coverage and parser unit tests
```

Key invariants (borrowed from civicord/tieout discipline):

- Every fact traceable to a source row + retrieval timestamp.
- The ledger is append-only; re-runs don't rewrite history, they append
  corrections.
- "Uncontracted spend" is a first-class category, never silently dropped.
- Measured vs estimated is always labeled.

## Build plan (Dec 14–20)

- **Mon 14**: kickoff; scaffold repo; Socrata pollers pulling full history
  once, then incremental. Save first raw snapshots.
- **Tue 15**: normalization layer + parser tests against sampled rows.
- **Wed 16**: contract↔payment join; compute the headline stats
  (% uncontracted, top vendors, dept breakdown). *Spec written today.*
- **Thu 17**: API + static web surfaces; deploy somewhere stable.
- **Fri 18**: submissions open — submit early draft; polish demo path.
- **Sat 19**: record demo video (problem → walkthrough → live run →
  favorite Nexus feature); final numbers check.
- **Sun 20**: buffer + submit by 11:59 PM PT. Office hours 10–11 AM PT.

## Demo video outline (required structure)

1. **Problem**: Chicago publishes contracts and payments as two datasets;
   nobody joins them. Half the money has no contract behind it.
2. **Walkthrough**: what we built, how Nexus was used (show agent session).
3. **Live demo**: open vendor page → show contract → show payments →
   open "uncontracted spend" view with real numbers.
4. **"My favorite feature about Fireworks Nexus is…"** + example from build.

## Merge-back plan (post-hackathon)

- `ingest/` + `normalize/` are generic "municipal open-data adapter"
  patterns → candidate for civicord's jurisdiction/dataset-family layer.
- `ledger/` + `evidence/` concepts mirror civicord's `sources`/`changes`
  model — evaluate whether a shared evidence package is worth extracting.
- Product could become `products/civicord` dataset family #2 ("public
  finance") or stand alone as `products/janus` — decide after
  judging/feedback.

## Risks

- **Payments data lag/quality**: `check_date` parsing edge cases; if recent
  payments lag contracts by months, the "uncontracted" stat needs a
  time-window caveat — say so in the demo.
- **Join coverage ambiguity**: fuzzy vendor matches could overstate
  contract linkage — report match-method breakdown, don't hide it.
- **Scope creep**: one city, two datasets, three views. No map, no
  alerts, no second city — those are post-hackathon.
- **Nexus verification**: keep per-builder dashboard screenshots;
  usage must visibly map to this repo.
