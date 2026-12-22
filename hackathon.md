# Hackathon log

- **Project:** Janus
- **Event:** Build Break
- **What it does:** Joins Chicago's payment record to its contract register, watches the source datasets for republished data on a schedule, and carries moderated reader annotations that reach every open browser in realtime.
- **Live app:** https://udirobert.github.io/janus/
- **Repo:** https://github.com/udirobert/janus
- **Frontend:** Other
- **Convex deployment:** https://enduring-cobra-684.eu-west-1.convex.cloud
- **Components:** none
- **Partner stack:** convex, sentry
- **Convex features:** schema, indexes, realtime queries, mutations, actions, scheduled functions, crons, typed env config
- **Auth:** none
- **AI models:** deepseek-v4p1-flash-1214-ultrafast (offline advisory generation via Fireworks Nexus)
- **Started:** 2026-12-16T00:43:58Z
- **Last updated:** 2026-12-22T17:14:32Z

## Partner evidence

- **Convex:** Deployed to production (`enduring-cobra-684`). Optional shared source checks, a six-hour cron, compact reactive publication-diff batches, moderated reader notes, and a public moderation ledger. The cron ran on its own after deploy and recorded the live portal reading (189,643 contracts / 498,131 payments rows); the browser feed updates without a refresh (`convex/schema.ts`, `convex/watch.ts`, `convex/crons.ts`, `docs/watch.js`, `docs/index.html`).
- **Sentry:** Connected on the production deployment — one sanitized event per portal check that fails (error), and one when a later check recovers (info), over Sentry's HTTPS envelope endpoint, no SDK. Failure events carry only a constrained machine classification (`metadata-read`, `diff-read`, `diff-inconsistent`, `diff-invariant`, or `unknown`) plus a matching fingerprint, so diff-observation failures do not collapse into one opaque issue; no request data, row content, user data, or DSN is sent. Quiet checks send nothing. Delivery verified against the live project: event "Janus Sentry verification event" landed as issue `JANUS-1` (`npx convex run sentry:verify --prod`), and a successful check afterwards added no issue. The DSN lives in the deployment env only, never the repo; an unset DSN disables reporting, and a set-but-unrecognized DSN logs instead of failing silently (`convex/sentry.ts`, `convex/watch.ts`, `test/watch.test.ts`).

## Log

### 2026-12-21 - 06bad3a
Built the ledger from the December 16 specification, originally for the Fireworks Ultra-fast Buildathon. Joined payments by contract number, kept direct vouchers and unmatched numbers separate, and labeled generated commentary as advisory (`pipeline/build.py`, `pipeline/advisory.py`, `docs/app.js`).

### 2026-12-21 - 51cad08
Added shareable vendor views and source checks against Chicago's row counts and update timestamps. The static site checks directly on request. The optional shared monitor records changes without replacing published figures (`docs/portal.js`, `docs/watch.js`, `convex/watch.ts`).

### 2026-12-21 - f0ddb7a
Deployed the shared monitor to production and pointed the published page at it. The cron fired on its own and stored the current portal reading; repeated identical readings store no duplicate rows. Added recovery for stalled checks and unavailable shared feeds, and a DSN that is set but malformed now logs rather than disabling reports silently (`convex/watch.ts`, `convex/sentry.ts`, `docs/watch.js`, `docs/index.html`, `test/watch.test.ts`).

### 2026-12-21 - cfd52bb
Connected Sentry on production and added a one-shot verification action so the wiring can be checked end to end. The verification event arrived in the project as `JANUS-1` (`convex/sentry.ts`, `test/watch.test.ts`).

### 2026-12-21 - b48b812
A check that succeeds after a failed one now reports a recovery event, so the Sentry project hears about the end of an outage and stays quiet otherwise. Verified on production: a forced check stored no duplicate observation and added no issue (`convex/schema.ts`, `convex/watch.ts`, `convex/sentry.ts`, `test/watch.test.ts`).

### 2026-12-21 - 903070d
Design pass on the published ledger: editorial serif display, softer cards, hover and focus states, and reduced-motion support (`docs/styles.css`, `docs/index.html`).

### 2026-12-21 - 33e9dd2
Fixed mobile horizontal overflow in the data tables; a 390px viewport verified clean across all six views (`docs/styles.css`).

### 2026-12-21 - 0d5f20d
Added moderated reader annotations. Any reader can attach a context, correction or question note to a vendor entry; nothing is public until a moderator approves it in the key-gated console (`docs/admin.html`, unlisted). Approved notes appear in every open browser without a refresh, and the pending-queue length is public. Verified live end-to-end: a note submitted through the reader UI updated the queue count reactively, was approved in a separate browser, and appeared in the first browser without a reload. Abuse walls are structural rather than account-based: honeypot accept-and-drop, length validation, a 100-note queue cap, and moderation-gated visibility (`convex/annotations.ts`, `docs/annotations.js`, `docs/app.js`, `test/annotations.test.ts` — 11 cases).

### 2026-12-21 - e08937a
Reader notes reach the overview: approved notes and the pending-queue count load on first paint, so a visitor sees the live layer without opening a vendor (`convex/annotations.ts`, `docs/annotations.js`, `docs/app.js`, `test/feed.test.ts`).

### 2026-12-21 - de446c5
Added approved-count badges to the vendor list so entries carrying reader notes are marked in search results (`annotations:approvedCounts` feeds a synchronous badge lookup; one shared subscription repaints on moderation changes). Fixed the paint race where counts arriving before the 4.3MB vendor index never repainted. Seeded maintainer context notes for Cook County Treasurer and Nationwide Retirement Solution through the real submit-and-moderate path — four approved notes now cover the highest-traffic vendor pages (`convex/annotations.ts`, `docs/annotations.js`, `docs/app.js`, `test/feed.test.ts`).

### 2026-12-21 - 59626e7
Week 2 turned the source monitor into a publication watchdog. When Chicago's payments dataset passes the stored watermark, the Convex action now reads Socrata row-level `:created_at`/`:updated_at` fields and stores a compact append-only batch: gross created/revised rows and dollars, the direct-voucher split, net portal movement, sample rows, source-row IDs, and before/after portal totals. It does not mirror the payment dataset; the row watermark comes from a `max(:updated_at)` aggregate rather than the 100-row provenance sample, so large batches cannot re-ingest themselves. Verified end to end on dev: the first real post-snapshot batch recorded 238 gross rows totaling $42,995,399.69, of which 237 rows / $42,964,352.09 are direct voucher, while net portal movement is +237 rows / +$42,964,352.09. The apparent one-row / $31,047.60 gross-net gap is preserved and labeled as visible replacement-or-removal evidence, not smoothed over or interpreted as intent. The static method page now explains the distinction between frozen reproducible figures and live portal deltas (`docs/portal.js`, `convex/schema.ts`, `convex/watch.ts`, `docs/watch.js`, `docs/app.js`, `test/watch.test.ts`).

The reader-evidence layer grew with it: notes can carry a bounded optional source reference, and a public moderation ledger exposes decision counts and recent decision metadata without rejected note text. The overview now opens with a three-minute judge path linking the finding, live proof, human layer and method. Reduced-motion preferences are respected for in-page scrolling, and the footer now names Build Break rather than the superseded Fireworks event. Verification: `pipeline/check.py` passes, `tsc --noEmit` passes, and 42 backend tests pass (`convex/annotations.ts`, `docs/annotations.js`, `docs/index.html`, `docs/styles.css`, `test/annotations.test.ts`, `README.md`).

### 2026-12-21 - 1b445f4
Closed a reviewer-console gap in the evidence work: pending notes now display their optional evidence/source reference — linked only for http(s) URLs and escaped otherwise — before the approve/reject controls, so moderators can inspect provenance before publication (`docs/admin.html`).

### 2026-12-22 - 2de3c30
Strengthened the Week 2 evidence surface after the first live batch proved more interesting than the original display. Publication ingestion now records non-DV aggregate counts, dollars and up to six non-DV evidence rows alongside the chronological samples; an aggregate invariant rejects a batch if `DV + non-DV != created/revised`. The explorer links every recorded source row ID directly to Chicago's API, adds batch-level source queries for all created/revised rows and for the non-DV subset, and moves the model-generated advisory below the live evidence so the first viewport carries the finding and judge proof rather than commentary. The first production batch was enriched in place through a bounded one-shot internal action keyed to its original republication window — no totals were rewritten (`docs/portal.js`, `convex/schema.ts`, `convex/watch.ts`, `docs/watch.js`, `docs/index.html`, `test/watch.test.ts`).

The gross/net bridge is now explicit: **238 rows / $42,995,399.69 gross new activity** versus **+237 rows / +$42,964,352.09 net movement**, mechanically implying **one removed row with a signed amount of $31,047.60** because the batch has no revisions. A separate zero-dependency artifact checks the visible non-DV row against the frozen snapshot: voucher `PVCI26CI304509` appears exactly once there, at line 496,238, with amount, check date, department, contract and vendor all matching exactly; exactly one matching voucher row was live when generated. Janus labels this a **replacement candidate**, not a proven deletion pairing, because Socrata exposes no deletion log. The artifact is regenerated by `pipeline/publication_replacement_evidence.py` and verified offline by `pipeline/check.py`; README now carries the Week 2 proof and screenshot (`docs/data/publication-replacements.json`, `docs/images/janus-week2-live-proof.png`, `README.md`). Production deploy and the corrected bounded enrichment both completed on `enduring-cobra-684`; verification remains 44/44 tests, `tsc --noEmit`, and `pipeline/check.py` passing.

### 2026-12-22 - Week 2 entry edit
After production verification, the existing Week 2 entry was edited once rather than piecemeal. The uploaded screenshot is the live production first viewport: headline finding, direct-voucher caveat, and judge path with the net/gross batch numbers plus replacement-candidate signal. The summary now reads: "Janus joins Chicago's contracts and payments: 498,131 payments/$122.4B; 41–46% of yearly dollars since 2022 lack contract numbers. Its watchdog explains republication live. First delta: 238 rows/$43.0M, 99.6% direct-voucher, with a source-linked replacement candidate." The uploaded image hash exactly matches `docs/images/janus-week2-live-proof.png`; only Convex and Sentry remain checked. Immediately after saving the form briefly showed `in review`; on reload it showed `in the gallery`, and the public Week 2 gallery displayed Janus with the new summary and screenshot among four submissions.

### 2026-12-22 - 5e70d6c
Reframed the product boundary without pretending coverage that does not exist. Janus now brands as an evidence ledger for public payments, with Chicago explicitly labeled the first market/ledger rather than the whole product. The method page states the expansion boundary plainly: a second market must earn its own source adapter, frozen snapshot, mechanical join artifacts, publication watcher, provenance and annotation namespace. The shared watcher now has a narrow `activeMarket` seam for market identity, source host and dataset IDs, while the Python ingestion pipeline remains honestly Chicago-specific until a second adapter is needed. Verification after the change: 44/44 tests, `tsc --noEmit`, `pipeline/check.py`, desktop/mobile rendering, and no horizontal overflow (`README.md`, `docs/index.html`, `docs/app.js`, `docs/portal.js`, `test/watch.test.ts`).

### 2026-12-22 - market-framing entry edit
Published the market-framing commits (`5e70d6c`, `a98be0f`) to GitHub Pages, verified the real production title/tagline, eyebrow, judge proof and live batch rendering, and edited the Week 2 entry once more with the rebranded first-viewport capture. The approved 275-character summary now reads: "Janus faces public payments with contracts. First market: Chicago — 498,131 payments/$122.4B; 41–46% of payment dollars since 2022 lack contract numbers. Its watchdog explains republication live. First delta: 238 rows/$43M, 99.6% direct-voucher, with a replacement candidate." The uploaded screenshot hash exactly matches the production capture now stored in `docs/images/janus-week2-live-proof.png`; only Convex and Sentry remain checked. On reload the form showed `in the gallery`, and the public Week 2 gallery displayed the new copy and image.

### 2026-12-22 - San Francisco adapter validation
Selected San Francisco as the first evidence-qualified second-market candidate and built the initial adapter without changing the public Chicago ledger. The FY2027 validation slice contains 248,223 voucher accounting distribution lines / $8,548,123,954.8597 plus 50,762 Supplier Contracts project-team rows across 33,494 distinct register keys. Of the 111,291 lines carrying a contract key, 99.7008% of rows and 99.8981% of dollars match the register; the full slice partitions into 110,958 register-matched lines, 333 unmatched-key lines, 78,041 explicit Direct Payments lines, and 58,891 other uncontracted purchase-order lines. DataSF republishes payments as a full replacement — all 8,301,926 rows shared one Socrata row timestamp when validated — so the market is explicitly `snapshot-diff`, not Chicago-style row-watermark ingestion. The adapter writes immutable compressed snapshot directories, canonical row multiset digests, a validation artifact, and a tested multiset diff implementation; exact ten-thousandth-dollar integer units handle four-decimal source amounts. This is validation evidence only: no market switcher, explorer coverage, live watcher, or Convex namespace activation. Verification: 44/44 tests, `tsc --noEmit`, and `pipeline/check.py` including the San Francisco frozen-snapshot and synthetic diff checks (`pipeline/markets/san_francisco.py`, `pipeline/pull_san_francisco.py`, `pipeline/validate_san_francisco.py`, `pipeline/diff_san_francisco.py`, `docs/data/markets/san-francisco/validation.json`, `README.md`).

### 2026-12-22 - d5b0f21
Made the second-market evidence user-visible without inflating coverage. A new Markets view separates Chicago's live ledger from San Francisco's validated FY2027 adapter slice and renders the checked artifact directly: payment-path partition, exact rows/dollars, 99.7008% row-weighted and 99.8981% dollar-weighted register match rates, 50,762 contract constituent rows / 33,494 distinct keys, 9/9 passing invariants, canonical multiset digests, full-replacement timestamp evidence, source aggregate links, largest direct-payment vendors/departments, unmatched keys and caveats. The judge path now includes expansion evidence, the method page links the market surface, and horizontal evidence tables are keyboard-scrollable; an axe pass reports zero violations on the view after a small global muted-text contrast correction. Verified locally at desktop and 390px mobile widths with no page overflow, no console errors, working #markets deep links, 44/44 tests, `tsc --noEmit`, and `pipeline/check.py` (`docs/index.html`, `docs/app.js`, `docs/styles.css`).

After production publication, the watcher was already showing a second Chicago batch: 254 gross rows / $40,440,197.10, net +202 rows / +$28,166,892.12, with the accounting bridge mechanically implying 52 removed rows / $12,273,304.98. README now records that repeat-watch evidence and clearly says no replacement-candidate artifact has been generated for the second batch. The production screenshot evidence asset was refreshed to the new first viewport carrying Markets navigation and expansion evidence (`README.md`, `BUILD_BREAK.md`, `docs/images/janus-week2-live-proof.png`).
