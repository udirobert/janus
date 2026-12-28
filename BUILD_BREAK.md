# Build Break (buildbreak.sh) — opportunity note

> Decision record written 2026-12-21. Sources: the official event reference
> (`https://buildbreak.sh/llms-full.txt`, retrieved 2026-12-21), the live
> Week 1 approved gallery (53 entries, pulled from the event's own backend
> 2026-12-21), and the official Build Break skill's partner reference.
> Event runs 2026-12-14 → 2027-01-15. Week 2 opens Mon Dec 21, 9:00 AM PT.

## Week 2 update — conversion completed, strengthened entry live

The conversion risk described below has been retired. Janus is no longer a static analysis with a decorative backend: production Convex now carries the six-hour source monitor, compact append-only publication batches, reactive moderated reader notes, note provenance, and a public moderation ledger, with Sentry wired for failure, recovery, and cron execution monitoring. The first production publication batch is already visible and now inspectable: Chicago's post-snapshot republication shows **238 gross payment rows / $42,995,399.69 created or revised**, of which **237 rows / $42,964,352.09 are direct voucher**, while net portal movement is **+237 rows / +$42,964,352.09**. Because the batch has no revisions, the bridge mechanically implies **one removed row with a signed amount of $31,047.60**. The one visible non-DV row — voucher `PVCI26CI304509`, $31,047.60 to IDEXX DISTRIBUTION, INC — exactly matches one frozen-snapshot voucher row across amount, check date, department, contract and vendor. Janus labels it a replacement candidate, not a proven deletion pairing, and links both the source row and the checkable artifact.

As of the Week 2 check on 2026-12-21, the approved Week 2 gallery had only two entries: a realtime QA checklist board and a multiplayer detective game. The field will fill before Sunday, but the civic/public-interest lane remains effectively open. Janus now has the three properties the Week 1 strong-entry pattern rewarded: quantified evidence at unusual scale, a live moment a judge can inspect immediately, and a public-interest human layer. Because Week 1 winners are not announced until January 22, re-entering is a hedge: if Janus already won Week 1 it cannot win another weekly prize with the same app, but that cost is irrelevant unless another eligible app is ready this week. No such app is.

**Assessment outcome: the final Week 2 entry is live in the gallery.** The entry was edited one last time after the public Markets surface shipped, with a first-viewport screenshot carrying the product-level tagline, headline finding, live net/gross batch numbers, expansion-evidence judge card and Markets navigation. The approved 271-character summary is: "Janus faces public payments with contracts. Chicago is live: 498,131 payments/$122.4B; 41–46% of dollars since 2022 lack contract numbers. Its watchdog explains republication. SF's FY2027 adapter evidence is public: 248,223 lines/$8.5B, 99.9% keyed-dollar register match." The uploaded screenshot hash exactly matches the production capture stored in `docs/images/janus-week2-live-proof.png`; Convex and Sentry remain the only checked partner boxes. At verification the public Week 2 gallery displayed Janus with the final copy and image. Do not add partner padding; further edits should wait for a meaningful product or evidence delta because each save returns the entry to review.

Strategic positioning has also broadened without inflating the evidence claim: Janus now presents itself as an evidence ledger for public payments, with Chicago as the first market/ledger rather than a Chicago-only product. This is not multi-city support; the method page and README explicitly say a second market must earn the same source adapter, frozen snapshot, mechanical join artifacts, publication watcher, provenance and annotation namespace. That framing is stronger for judges because it separates a portable thesis from current coverage.

**Second-market adapter assessment, 2026-12-22:** San Francisco is now validated as the first second-market candidate, but only at adapter/evidence level. The FY2027 slice verifies 248,223 voucher distribution lines, a 99.8981% dollar-weighted contract-register match rate for contract-keyed lines, explicit direct-payment/uncontracted-PO partitioning, immutable compressed snapshots, canonical multiset digests and a tested snapshot-diff implementation. Critically, DataSF full-replacement publication means Chicago's row-watermark watcher cannot be reused. At that point it was **not yet a reason to edit the gallery entry again**: there was no market switcher, explorer surface, live watcher, Convex namespace migration, or user-visible San Francisco ledger. The next update below records the public-surface change that retired the user-visible part of that blocker.

**Market-surface update, later 2026-12-22:** the user-visible blocker is now retired. Commit `d5b0f21` adds a public Markets view that separates Chicago's live ledger from San Francisco's validated FY2027 adapter slice, shows the payment-path partition, join rates, snapshot digests, full-replacement watcher evidence, source queries and caveats, and repeatedly labels the slice as not live coverage. The judge path now includes that expansion evidence. This is enough for one final entry edit because the portability claim is now inspectable in the product rather than repo-only. The summary should not claim a full San Francisco ledger, market switcher, watcher, or annotation namespace — none exists yet. A second Chicago production batch also landed the same day: 254 gross rows / $40,440,197.10, net +202 rows / +$28,166,892.12, mechanically implying 52 removed rows / $12,273,304.98. That strengthens the watchdog proof, but no replacement-candidate artifact has been generated for the second batch, so copy should not imply one.

**Sentry-depth update, evening 2026-12-22:** the remaining sponsor-depth weakness has been addressed without adding performative partner logos. Commit `d0847ac` makes the existing six-hour Convex watchdog report Sentry Crons executions: `in_progress` at start, `ok`/`error` with duration at completion, declarative six-hour monitor configuration, explicit production environment, throttled-scheduler accounting, and no user/row/request data. Production verification exposed and fixed a real first-run ingestion-order edge; the final approved verification tick automatically closed in Sentry after 1,495 ms, with the monitor active, zero processing errors, and the next check-in expected at 2026-12-23T00:51:00Z. This materially strengthens the sponsor story because Sentry now monitors the product's most important recurring job rather than merely receiving rare error events. It is **not** a reason to edit the gallery entry again: Sentry was already checked, the improvement is operational rather than judge-visible product surface, and each edit returns the entry to review.

**Customer-discovery decision, evening 2026-12-22:** the next highest-value work is demand validation, not more invisible infrastructure or speculative market expansion. The objective is evidence of use rather than revenue: municipal procurement cycles are too slow for a meaningful one-week sales target. The first audience is investigative journalists and civic watchdogs who already verify public spending; the second is government-finance researchers and civic-data practitioners who can assess methodological usefulness; the third is procurement/vendor-facing organizations that can test whether there is eventual willingness to pay. Public agencies and inspectors general are useful design validators, not near-term customers. The working targets are 20–30 highly personalized outreach messages, 5–8 substantive replies, 3–5 feedback conversations, one or two attributable use cases or quotes, and ideally one pilot/advisor relationship. Product changes should follow repeated user friction rather than precede it; San Francisco remains validated adapter evidence, not a reason to build further coverage before users ask for it. Outreach must not overclaim misconduct, manufacture annotations, or turn reconciliation artifacts into accusations. The operating strategy is deliberately not a template-heavy outreach package: use evidence-first bespoke outreach, one high-trust community channel, and at most one bounded anchor-pilot ask. The detailed strategy, alternatives, first-wave hypotheses, discovery guide, and guardrails live in `customer-discovery.md`.

## Week 3 update — replacement-candidate evidence expanded

The watcher kept producing: five publication batches are now stored (the public status query surfaces the latest five), all post-snapshot republication windows. The frozen-snapshot artifact was regenerated across every stored batch's non-DV evidence rows — 27 evaluated, **five replacement candidates**: the original IDEXX row re-verified, plus four new exact matches (WHITE CRANE WELLNESS CENTER $910.00, H.A.C.I.A. $2,602.54, US.LEGAL. SUPPORT $719.75, FRANK COONEY CO $3,814.44), each a unique voucher + unique visible-field tuple in both the snapshot and live portal. The other 22 evaluated rows are not candidates (mostly genuinely new vouchers absent from the snapshot, or ambiguous multi-match vouchers); four stored sample rows no longer resolve live, consistent with a churning publication window. Candidate dollars are small — this is mechanism proof that republication rewrites row identity, not a spend finding. The evidence tables now badge every candidate row rather than only a batch's first non-DV sample (`docs/data/publication-replacements.json`, `docs/watch.js`). `pipeline/check.py` verifies all 27 rows offline. This is the Week 3 re-entry delta: more live batches on the page, more inspectable replacement candidates, same honest labeling.

The remainder of this note is preserved as the original Week 1 conversion analysis. Where it describes the Convex integration as a gap or the decision as open, the update above supersedes it.

## Why janus is the candidate

**janus is the only project in the workshop that is both age-eligible and
architecturally close.** The hard eligibility rule, verbatim from the FAQ:

> **Can I enter an app I started before December 14?**
> **No. Your app has to be new.**

janus's first commit is 2026-12-16 — inside the window. Everything else with
a prepared Build Break build log (grunds 2026-09-05, clawdy 2026-10-07,
doorknock 2026-11-15, databard 2026-04-17, civicord 2026-09-07) predates the
event and is ineligible by the letter of the rules. Other in-window builds
(night-shift-reddit, inkwell, counterweight-ferry, depthproof, protorun) are
the right age but wrong shape — none uses Convex, and none is a natural fit.

The other hard requirements janus already meets or nearly meets:

- **Live URL:** yes — https://udirobert.github.io/janus/
- **Public GitHub repo:** yes — https://github.com/udirobert/janus
- **Built with Convex + at least one partner:** **no — this is the gap.**
  Everything below is about closing it honestly.

No exclusivity rule exists in the FAQ: entering janus in the HackerSquad
event does not disqualify it here. Age eligibility does not expire week to
week — an app started after Dec 14 can be entered in any later week, and
re-entered across weeks. One submission per person/team per week; entries
are editable until the week closes (Sundays 11:59 PM PT; Week 5 final is
Fri 2027-01-15 **5:00 PM** PT). Winners announced 2027-01-22.

## Week 1 field research — 53 approved entries, read in full

### Partner usage frequency (the crowded and open lanes)

| Partner | Entries | Lane |
|---|---|---|
| convex | 53 | required |
| sentry | 36 | saturated — table stakes, not a differentiator |
| firecrawl | 20 | crowded |
| mastra | 17 | crowded |
| assemblyai | 15 | crowded, but demos well |
| workos | 11 | moderate |
| daytona | 10 | moderate, clustered in devops entries |
| entire | 9 | moderate |
| supermemory | 5 | open-ish |
| composio | 3 | open |
| photon | 3 | open |
| treg | 2 | open |
| anchorbrowser | 2 | open |
| instabox | 2 | open |
| gitcafe | 2 | open |
| hedra | 1 | nearly empty |
| revyl | **0** | **completely empty — no Week 1 entry used it** |

Partners per entry (excluding Convex): mode is 1–3; only 8 entries used 5+.
Breadth is common; depth is rare. Judges are partner employees who each
judge what they know — an open lane with real depth beats a crowded lane
with a shallow integration.

### Archetype census (what the field looks like)

- **Web/page watchers** (Firecrawl + cron + live feed): 6 entries —
  driftwatch, changelog-watcher, smart-web-watcher, hackathon-radar ×2,
  dropradar. CROWDED. Do not build another watcher.
- **Devops / sandbox / incident tooling** (Daytona-heavy): ~9 entries —
  canary, theseus, blackbox, nightshift-oncall, gremlin-arena, kubik,
  breakroom, fixproof, exit-drill. CROWDED, and strong.
- **Realtime queues / boards / feeds**: ~7 entries — helpqueue, shiplog,
  antredesa, clipwell, shiftloom, girabrani, kolo-circle. Mostly thin.
- **Voice apps**: ~7 entries — pitchroast, kefi, booth, read-to-me, aloud,
  vroom, warroom. AssemblyAI demos well but the lane is busy.
- **Games / playful realtime**: ~6 entries — spell-duel, snowglobe, latchbox,
  bakaraoke, qed, vroom, branch. Moderately busy, high judge appeal.
- **Agent guardrails/receipts**: 2 entries — mandate-live, agent-receipt.
- **Civic / public-interest data**: **1 entry — sorry-wave** (Georgia DOT
  crash records mapped to real intersections, AssemblyAI voice reporting).
  Effectively an open lane, and it is *our* lane.

### What separates strong entries (consistent pattern)

1. **Quantified adversarial demos.** Mandate Live: "unguarded loses $984,
   guarded loses $0." Quorum: evaluated on 120 VizWiz questions. Theseus:
   "backtested at 13/13 on real Dependabot PRs." Numbers beat adjectives.
2. **A live moment a judge can see in one click** — realtime multiplayer,
   a board that moves, a voice that transcribes in front of them.
3. **Human stakes.** The three most memorable entries are emotional:
   read-to-me (grandparents reading to kids at distance), chorus (voices
   of people you love), sorry-wave (a student nearly hit crossing to
   class). Public-data work lands when it is framed as a person story,
   not a database story.
4. **Real data at real scale.** Sorry Wave leads with "226 Georgia DOT
   records at Chastain and Frey." janus's equivalent — 498,131 payments,
   $21.8B uncontracted — is stronger than anything in the field on this axis.

## The conversion plan — closing the Convex gap honestly

The risk to avoid: bolting Convex onto a finished static site reads as
integration-as-costume, and the judges' agents scan for exactly that. The
defense is that each piece below is something a static site *cannot do* —
they are real product capabilities, not decoration. The zero-dependency
static mirror stays as the archival/reproducibility layer; the Convex layer
is the live product.

### Proposed feature set (each justified by a real user need)

1. **Reactive explorer backend.** Serve explorer state from Convex queries
   instead of precomputed JSON only. Justification: enables the two
   features below; static JSON cannot change after deploy.
2. **Portal-watch crons — the headline feature.** Chicago's Socrata
   datasets *update*. A Convex cron re-checks the portal on a schedule,
   Firecrawl change-tracking watches the dataset pages, and when the city
   republishes, the ledger re-joins and the explorer updates live — with a
   visible "as of" stamp and a diff feed (what changed since last snapshot).
   This is a genuinely useful watchdog feature no static site can offer,
   and it makes the app's live moment: *watch the public record change*.
3. **Public annotations / corrections queue.** Readers flag a mismatch or
   add context beside a vendor or contract; moderated review queue;
   approved annotations appear live for everyone. Realtime by construction.
4. **Sentry** for error monitoring and tracing (table stakes — 36 of 53
   entries have it; absence is conspicuous).

Partner stack: **convex + firecrawl + sentry** (3, matching the modal
depth) — optionally + supermemory *only if* reader memory of watched
vendors is real. Do not pad.

### The pitch shape (following the field's strong-entry pattern)

Lead with the numbers already in hand — 48.4% of payment transactions,
$21.8B with no contract — then the live moment: "the city republished the
payment record on Tuesday; watch the ledger re-join itself." Then one
human frame: a small vendor or a journalist checking what a company is
really owed. Quantified, live, human — in that order.

## Honest risks

- **Conversion effort is real.** ~500k rows is heavy for naive Convex
  storage; the design must aggregate server-side and store derived
  documents, not raw rows. Estimate: 3–5 focused days for a credible
  Week 2/3 entry. If it can't be made genuinely reactive, don't submit.
- **The HackerSquad story was zero-dependency purity.** The two events
  reward opposite aesthetics. The Convex version must be framed as the
  product growing a live layer, not a rewrite — and the static mirror
  should keep working exactly as it does today.
- **One entry per week across the whole workshop.** If janus takes
  Week 2, nothing else can be entered that week — including any fresh
  build. Decide the weekly sequence deliberately: currently nothing else
  eligible exists, so this is only a constraint if a new build starts.
- **Rules exposure elsewhere in the workshop (not janus's problem, but
  recorded here once):** grunds is in the approved Week 1 gallery despite
  being age-ineligible; its own hackathon.md prints `Started: 2026-09-05`.
  That entry's exposure is independent of anything decided here.

## Decision

**Open.** Recommended path: convert janus for a Week 2 or Week 3 entry with
the portal-watch cron as the headline live feature, firecrawl + sentry as
the partner evidence, and the static mirror preserved. The fallback — a
fresh small Convex app — is weaker because it abandons the only asset the
workshop has that is simultaneously eligible, data-rich, and in an open
competitive lane.

## Sources

- Event reference: https://buildbreak.sh/llms-full.txt (2026-12-21)
- Rules/FAQ: same document — new-app rule, one-per-week, week windows,
  judging ("judges and agents look at each repo and project to confirm the
  app uses the Build Break partner stack")
- Week 1 gallery: 53 approved entries, pulled from the event backend
  2026-12-21; archetype census and partner frequencies computed from it
- Partner integration signals: official skill reference at
  https://github.com/waynesutton/buildbreak/tree/main/skills/buildbreak
