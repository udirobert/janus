# Hackathon log

- **Project:** Janus
- **Event:** Build Break
- **What it does:** Joins Chicago payments to contract records and checks whether the source datasets have changed since the snapshot was built.
- **Live app:** https://udirobert.github.io/janus/
- **Repo:** https://github.com/udirobert/janus
- **Frontend:** Other
- **Convex deployment:** enduring-cobra-684 (production, `ungethe:janus`)
- **Components:** none
- **Partner stack:** convex, sentry
- **Convex features:** schema, indexes, realtime queries, mutations, actions, scheduled functions, crons
- **Auth:** none
- **AI models:** deepseek-v4p1-flash-1214-ultrafast (offline advisory generation via Fireworks Nexus)
- **Started:** 2026-12-16T00:43:58Z
- **Last updated:** 2026-12-21T03:09:00Z

## Partner evidence

- **Convex:** Deployed to production (`enduring-cobra-684`). Optional shared source checks, six-hour cron, and reactive history of the last six distinct readings. The cron ran on its own after deploy and recorded the live portal reading (189,643 contracts / 498,131 payments rows); the browser feed updates without a refresh (`convex/schema.ts`, `convex/watch.ts`, `convex/crons.ts`, `docs/watch.js`, `docs/index.html`).
- **Sentry:** Connected on the production deployment — one sanitized event per portal check that fails (error), and one when a later check recovers (info), over Sentry's HTTPS envelope endpoint, no SDK. Quiet checks send nothing. Delivery verified against the live project: event "Janus Sentry verification event" landed as issue `JANUS-1` (`npx convex run sentry:verify --prod`), and a successful check afterwards added no issue. The DSN lives in the deployment env only, never the repo; an unset DSN disables reporting, and a set-but-unrecognized DSN logs instead of failing silently (`convex/sentry.ts`, `convex/watch.ts`, `test/watch.test.ts`).

## Log

### 2026-12-21 - 06bad3a
Built the ledger from the December 16 specification, originally for the Fireworks Ultra-fast Buildathon. Joined payments by contract number, kept direct vouchers and unmatched numbers separate, and labeled generated commentary as advisory (`pipeline/build.py`, `pipeline/advisory.py`, `docs/app.js`).

### 2026-12-21 - 51cad08
Added shareable vendor views and source checks against Chicago's row counts and update timestamps. The static site checks directly on request. The optional shared monitor records changes without replacing published figures (`docs/portal.js`, `docs/watch.js`, `convex/watch.ts`).

### 2026-12-21 - working tree
Added recovery for stalled checks and unavailable shared feeds. Tested the scheduled action in memory and kept the last good observation after failures (`convex/watch.ts`, `docs/watch.js`, `test/watch.test.ts`).

### 2026-12-21 - working tree (deployment)
Deployed the shared monitor to production and pointed the published page at it. The cron fired on its own and stored the current portal reading; repeated identical readings store no duplicate rows. A DSN that is set but malformed now logs rather than disabling reports silently (`convex/sentry.ts`, `docs/index.html`, `hackathon.md`, `test/watch.test.ts`).

### 2026-12-21 - working tree (Sentry)
Connected Sentry on production and added a one-shot verification action so the wiring can be checked end to end. The verification event arrived in the project as `JANUS-1` (`convex/sentry.ts`, `test/watch.test.ts`).

### 2026-12-21 - working tree (recovery reporting)
A check that succeeds after a failed one now reports a recovery event, so the Sentry project hears about the end of an outage and stays quiet otherwise. Verified on production: a forced check stored no duplicate observation and added no issue (`convex/schema.ts`, `convex/watch.ts`, `convex/sentry.ts`, `test/watch.test.ts`).
