import { v } from "convex/values";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  ledgerSnapshot,
  readNonDvPublicationEvidence,
  readPaymentPublication,
  readPortal,
} from "../docs/portal.js";
import { reportCronCheckIn, reportEvent } from "./sentry.js";

const COOLDOWN_MS = 5 * 60 * 1000;
const HISTORY_LIMIT = 6;

const sourceReading = v.object({ rows: v.number(), updatedAt: v.number() });
const readingPair = v.object({ contracts: sourceReading, payments: sourceReading });

const publicationSampleRow = v.object({
  rowId: v.string(),
  createdAt: v.number(),
  updatedAt: v.number(),
  amount: v.optional(v.number()),
  voucherNumber: v.optional(v.string()),
  checkDate: v.optional(v.string()),
  department: v.optional(v.string()),
  contractNumber: v.optional(v.string()),
  vendor: v.optional(v.string()),
});

// The external reader returns this without observedAt; finish stamps that in
// the same transaction as the observation so a batch can never be half-written.
const publicationReading = v.object({
  dataset: v.literal("payments"),
  sinceUpdatedAt: v.number(),
  untilUpdatedAt: v.number(),
  maxRowUpdatedAt: v.union(v.null(), v.number()),
  rows: v.number(),
  dollars: v.number(),
  newRows: v.number(),
  newDollars: v.number(),
  dvRows: v.number(),
  dvDollars: v.number(),
  nonDvRows: v.optional(v.number()),
  nonDvDollars: v.optional(v.number()),
  nonDvSampleRows: v.optional(v.array(publicationSampleRow)),
  portalRowsBefore: v.number(),
  portalRowsAfter: v.number(),
  portalDollarsBefore: v.number(),
  portalDollarsAfter: v.number(),
  sampleRows: v.array(publicationSampleRow),
  rowIds: v.array(v.string()),
  rowIdsTruncated: v.boolean(),
});
const publicationView = v.object({
  observedAt: v.number(),
  ...publicationReading.fields,
});
const publicationEvidence = v.object({
  nonDvRows: v.number(),
  nonDvDollars: v.number(),
  nonDvSampleRows: v.array(publicationSampleRow),
});

const METADATA_FIELDS = [
  "description",
  "category",
  "attribution",
  "tagsJson",
  "customFieldsJson",
  "columnsJson",
] as const;

const metadataEntry = v.object({
  dataset: v.union(v.literal("contracts"), v.literal("payments")),
  description: v.string(),
  category: v.string(),
  attribution: v.string(),
  tagsJson: v.string(),
  customFieldsJson: v.string(),
  columnsJson: v.string(),
});

const metadataDiff = v.object({
  field: v.string(),
  before: v.union(v.null(), v.string()),
  after: v.union(v.null(), v.string()),
});

const metadataChangeView = v.object({
  dataset: v.union(v.literal("contracts"), v.literal("payments")),
  observedAt: v.number(),
  baseline: v.boolean(),
  diffs: v.array(metadataDiff),
});

type Reading = {
  rows: number;
  updatedAt: number;
  metadata?: {
    description: string;
    category: string;
    attribution: string;
    tagsJson: string;
    customFieldsJson: string;
    columnsJson: string;
  };
};
type Pair = { contracts: Reading; payments: Reading };
type PublicationSampleRow = {
  rowId: string;
  createdAt: number;
  updatedAt: number;
  amount?: number;
  voucherNumber?: string;
  checkDate?: string;
  department?: string;
  contractNumber?: string;
  vendor?: string;
};
type PublicationEvidence = {
  nonDvRows: number;
  nonDvDollars: number;
  nonDvSampleRows: PublicationSampleRow[];
};
type WatchFailureKind = "metadata-read" | "diff-read" | "diff-inconsistent" | "diff-invariant" | "unknown";

function publicationFailureKind(error: unknown): WatchFailureKind {
  const message = error instanceof Error ? error.message : "";
  if (message === "Portal changed during publication read") return "diff-inconsistent";
  if (message.startsWith("Invalid publication")) return "diff-invariant";
  return "diff-read";
}

type PublicationReading = {
  dataset: "payments";
  sinceUpdatedAt: number;
  untilUpdatedAt: number;
  maxRowUpdatedAt: number | null;
  rows: number;
  dollars: number;
  newRows: number;
  newDollars: number;
  dvRows: number;
  dvDollars: number;
  nonDvRows?: number;
  nonDvDollars?: number;
  nonDvSampleRows?: PublicationSampleRow[];
  portalRowsBefore: number;
  portalRowsAfter: number;
  portalDollarsBefore: number;
  portalDollarsAfter: number;
  sampleRows: PublicationSampleRow[];
  rowIds: string[];
  rowIdsTruncated: boolean;
};

function samePair(a: Pair | null | undefined, b: Pair): boolean {
  if (!a) return false;
  return (["contracts", "payments"] as const).every(
    (k) => a[k].rows === b[k].rows && a[k].updatedAt === b[k].updatedAt,
  );
}

async function latestObservation(ctx: QueryCtx | MutationCtx) {
  const [row] = await ctx.db
    .query("observations")
    .withIndex("by_checkedAt")
    .order("desc")
    .take(1);
  return row ?? null;
}

/**
 * Internal: the exclusive row-updated-at watermark and portal totals at the
 * end of the last compact diff. Before the first diff, the frozen ledger
 * snapshot is the baseline — that is what lets a fresh deployment backfill the
 * batch Chicago has already published since the static ledger was built.
 */
export const publicationCursor = internalQuery({
  args: {},
  returns: v.object({
    sinceUpdatedAt: v.number(),
    rowsBefore: v.number(),
    dollarsBefore: v.number(),
    bootstrapped: v.boolean(),
  }),
  handler: async (ctx) => {
    const [latest] = await ctx.db
      .query("publicationBatches")
      .withIndex("by_dataset_until", (q) => q.eq("dataset", "payments"))
      .order("desc")
      .take(1);
    if (!latest) {
      return {
        sinceUpdatedAt: ledgerSnapshot.retrievedAtMs,
        rowsBefore: ledgerSnapshot.paymentsRows,
        dollarsBefore: ledgerSnapshot.paymentsDollars,
        bootstrapped: true,
      };
    }
    return {
      // rowsUpdatedAt is whole-second metadata while row :updated_at carries
      // milliseconds; keep the maximum so the next read cannot re-ingest rows
      // from the batch that established the cursor.
      sinceUpdatedAt: Math.max(
        latest.sinceUpdatedAt,
        latest.untilUpdatedAt,
        latest.maxRowUpdatedAt ?? 0,
      ),
      rowsBefore: latest.portalRowsAfter,
      dollarsBefore: latest.portalDollarsAfter,
      bootstrapped: false,
    };
  },
});

function newCheckInId(): string {
  let id = "";
  for (let i = 0; i < 32; i++) {
    id += Math.floor(Math.random() * 16).toString(16);
  }
  return id;
}

/**
 * Shared starter for the public mutation and the cron tick. One check per
 * 5 minutes globally, regardless of who asks: on cooldown returns false,
 * otherwise upserts the singleton to 'checking' and schedules the poll.
 * A mutation body is a transaction, so the throttle is atomic. The cooldown
 * keys off startedAt only — a 'checking' row older than the window is a
 * stalled check, and `finish` already ignores results that aren't the
 * active startedAt, so re-arming is safe.
 */
async function startCheck(
  ctx: MutationCtx,
  monitorCheckInId: string | null = null,
): Promise<boolean> {
  const now = Date.now();
  const existing = await ctx.db
    .query("checks")
    .withIndex("by_key", (q) => q.eq("key", "portal"))
    .unique();
  if (existing && now - existing.startedAt < COOLDOWN_MS) {
    return false;
  }
  const patch = {
    key: "portal" as const,
    startedAt: now,
    state: "checking" as const,
    finishedAt: null,
  };
  if (existing) await ctx.db.patch(existing._id, patch);
  else await ctx.db.insert("checks", patch);
  await ctx.scheduler.runAfter(0, internal.watch.poll, {
    startedAt: now,
    monitorCheckInId,
  });
  return true;
}

/** Public read: current check state plus the latest 6 stored observations. */
export const status = query({
  args: {},
  returns: v.object({
    check: v.union(
      v.null(),
      v.object({
        startedAt: v.number(),
        state: v.union(v.literal("checking"), v.literal("ok"), v.literal("failed")),
        finishedAt: v.union(v.null(), v.number()),
      }),
    ),
    history: v.array(
      v.object({
        checkedAt: v.number(),
        contracts: sourceReading,
        payments: sourceReading,
      }),
    ),
    publications: v.array(publicationView),
    metadataChanges: v.array(metadataChangeView),
  }),
  handler: async (ctx) => {
    const check = await ctx.db
      .query("checks")
      .withIndex("by_key", (q) => q.eq("key", "portal"))
      .unique();
    const history = await ctx.db
      .query("observations")
      .withIndex("by_checkedAt")
      .order("desc")
      .take(HISTORY_LIMIT);
    const publications = await ctx.db
      .query("publicationBatches")
      .withIndex("by_dataset_until", (q) => q.eq("dataset", "payments"))
      .order("desc")
      .take(5);
    const metadataPerDataset = await Promise.all(
      (["contracts", "payments"] as const).map((dataset) =>
        ctx.db
          .query("metadataSnapshots")
          .withIndex("by_dataset_observed", (q) => q.eq("dataset", dataset))
          .order("desc")
          .take(4),
      ),
    );
    const metadataChanges = metadataPerDataset
      .flat()
      .sort((a, b) => b.observedAt - a.observedAt)
      .slice(0, 8)
      .map(({ dataset, observedAt, baseline, diffs }) => ({
        dataset,
        observedAt,
        baseline,
        diffs,
      }));
    return {
      check: check
        ? { startedAt: check.startedAt, state: check.state, finishedAt: check.finishedAt }
        : null,
      history: history.map(({ checkedAt, contracts, payments }) => ({
        checkedAt,
        contracts,
        payments,
      })),
      publications: publications.map(({ _id, _creationTime, ...batch }) => batch),
      metadataChanges,
    };
  },
});

/** Public: a visitor pressed Check now. True if a check was scheduled. */
export const requestCheck = mutation({
  args: {},
  returns: v.boolean(),
  handler: (ctx) => startCheck(ctx),
});

/** Internal: cron entry point, same throttle as visitor requests. */
export const tick = internalMutation({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const monitorCheckInId = env.SENTRY_CRON_SLUG ? newCheckInId() : null;
    const started = await startCheck(ctx, monitorCheckInId);
    if (!started && monitorCheckInId) {
      await ctx.scheduler.runAfter(0, internal.sentry.completeSkippedCron, {
        checkInId: monitorCheckInId,
      });
    }
    return started;
  },
});

/**
 * Internal evidence migration helper: fetch one stored batch by its republication
 * watermark. Batches are append-only evidence, so enrichment patches only the
 * derived non-DV fields rather than rewriting the observed totals.
 */
export const publicationBatchAt = internalQuery({
  args: { untilUpdatedAt: v.number() },
  returns: v.union(publicationView, v.null()),
  handler: async (ctx, { untilUpdatedAt }) => {
    const batch = await ctx.db
      .query("publicationBatches")
      .withIndex("by_dataset_until", (q) =>
        q.eq("dataset", "payments").eq("untilUpdatedAt", untilUpdatedAt),
      )
      .unique();
    if (!batch) return null;
    const { _id, _creationTime, ...view } = batch;
    return view;
  },
});

export const patchPublicationEvidence = internalMutation({
  args: { untilUpdatedAt: v.number(), evidence: publicationEvidence },
  returns: v.boolean(),
  handler: async (ctx, { untilUpdatedAt, evidence }) => {
    const batch = await ctx.db
      .query("publicationBatches")
      .withIndex("by_dataset_until", (q) =>
        q.eq("dataset", "payments").eq("untilUpdatedAt", untilUpdatedAt),
      )
      .unique();
    if (!batch) return false;
    await ctx.db.patch("publicationBatches", batch._id, evidence);
    return true;
  },
});

/**
 * Internal one-shot enrichment action. The first production batch was written
 * before non-DV evidence fields existed; this bounded reread uses the batch's
 * own maximum row timestamp as the upper bound, so later republications cannot
 * contaminate the historical evidence window.
 */
export const enrichPublicationBatch = internalAction({
  args: { untilUpdatedAt: v.number() },
  returns: v.union(
    v.literal("missing"),
    v.literal("current"),
    v.literal("enriched"),
  ),
  handler: async (ctx, { untilUpdatedAt }): Promise<"missing" | "current" | "enriched"> => {
    const batch = await ctx.runQuery(internal.watch.publicationBatchAt, { untilUpdatedAt });
    if (!batch) return "missing" as const;
    if (
      batch.nonDvRows !== undefined &&
      batch.nonDvDollars !== undefined &&
      batch.nonDvSampleRows !== undefined
    ) {
      return "current" as const;
    }
    const evidence = (await readNonDvPublicationEvidence({
      sinceUpdatedAt: batch.sinceUpdatedAt,
      untilRowUpdatedAt: batch.maxRowUpdatedAt,
    })) as PublicationEvidence;
    const patched: boolean = await ctx.runMutation(internal.watch.patchPublicationEvidence, {
      untilUpdatedAt,
      evidence,
    });
    return patched ? ("enriched" as const) : ("missing" as const);
  },
});

/**
 * Internal: perform the actual portal read off the mutation transaction.
 * When the payments dataset has moved past the compact-diff watermark, read
 * that diff too; a diff failure fails the check without advancing the watermark,
 * so the next run retries it. The outcome is recorded before the best-effort
 * Sentry delivery so a Sentry outage can never leave a check stuck 'checking'
 * or alter its status.
 */
export const poll = internalAction({
  args: {
    startedAt: v.number(),
    monitorCheckInId: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { startedAt, monitorCheckInId }) => {
    const jobStartedAt = Date.now();
    if (monitorCheckInId) {
      await reportCronCheckIn("in_progress", { checkInId: monitorCheckInId });
    }
    let result: Pair | null = null;
    let publication: PublicationReading | null = null;
    let failureKind: WatchFailureKind = "unknown";
    try {
      result = await readPortal();
    } catch {
      result = null;
      failureKind = "metadata-read";
    }
    if (result) {
      const cursor = await ctx.runQuery(internal.watch.publicationCursor, {});
      if (result.payments.updatedAt > cursor.sinceUpdatedAt) {
        try {
          publication = (await readPaymentPublication({
            sinceUpdatedAt: cursor.sinceUpdatedAt,
            untilUpdatedAt: result.payments.updatedAt,
            portalRowsBefore: cursor.rowsBefore,
            portalRowsAfter: result.payments.rows,
            portalDollarsBefore: cursor.dollarsBefore,
          })) as PublicationReading;
        } catch (error) {
          // A half-observed republication is worse than no observation: fail
          // the check so the next cron/user check retries the same watermark.
          result = null;
          failureKind = publicationFailureKind(error);
        }
      }
    }
    // Documentation fields travel in their own argument; the observation
    // reading itself stays the lean row-count/update-time pair.
    const metadata = result
      ? (["contracts", "payments"] as const)
          .filter((name) => result[name].metadata)
          .map((name) => ({ dataset: name, ...result[name].metadata! }))
      : undefined;
    const leanResult = result
      ? {
          contracts: { rows: result.contracts.rows, updatedAt: result.contracts.updatedAt },
          payments: { rows: result.payments.rows, updatedAt: result.payments.updatedAt },
        }
      : null;
    const outcome = await ctx.runMutation(internal.watch.finish, {
      startedAt,
      result: leanResult,
      publication: result ? publication : null,
      metadata,
    });
    // Best-effort and isolated from status: close the cron monitor execution,
    // then send one event on failure or one when a later check recovers. Quiet
    // manual runs send nothing. A stale superseded execution is deliberately
    // left open so Sentry can surface it as a timeout rather than a success.
    if (monitorCheckInId && outcome !== "stale") {
      await reportCronCheckIn(outcome === "failed" ? "error" : "ok", {
        checkInId: monitorCheckInId,
        durationSeconds: Math.max(0, (Date.now() - jobStartedAt) / 1000),
      });
    }
    if (outcome === "failed") {
      await reportEvent("Chicago source check failed", "error", { failureKind });
    } else if (outcome === "recovered") {
      await reportEvent("Chicago source check recovered", "info");
    }
    return null;
  },
});

/**
 * Internal: record the outcome. Guards that this is still the active check
 * (singleton 'checking' row with the same startedAt), stores the reading
 * only when it differs from the previous stored observation, and keeps at
 * most HISTORY_LIMIT observations. Returns what happened so the caller can
 * decide whether the event is worth reporting: 'stale' (nothing recorded),
 * 'failed', 'ok', or 'recovered' (ok after a failed check).
 */
export const finish = internalMutation({
  args: {
    startedAt: v.number(),
    result: v.union(readingPair, v.null()),
    publication: v.optional(v.union(publicationReading, v.null())),
    metadata: v.optional(v.array(metadataEntry)),
  },
  returns: v.union(
    v.literal("stale"),
    v.literal("failed"),
    v.literal("ok"),
    v.literal("recovered"),
  ),
  handler: async (ctx, { startedAt, result, publication, metadata }) => {
    const check = await ctx.db
      .query("checks")
      .withIndex("by_key", (q) => q.eq("key", "portal"))
      .unique();
    if (!check || check.state !== "checking" || check.startedAt !== startedAt) {
      return "stale" as const; // stale poll result — not the active check
    }
    const wasFailed = check.lastFinishedState === "failed";
    const finishedAt = Date.now();
    await ctx.db.patch(check._id, {
      state: result ? "ok" : "failed",
      finishedAt,
      lastFinishedState: result ? "ok" : "failed",
    });
    if (result) {
      if (publication) {
        // The active-check singleton makes duplicates unlikely, but the unique
        // dataset+until lookup keeps a retried stale edge from writing the same
        // republication twice. Publication batches are append-only evidence.
        const existing = await ctx.db
          .query("publicationBatches")
          .withIndex("by_dataset_until", (q) =>
            q.eq("dataset", "payments").eq("untilUpdatedAt", publication.untilUpdatedAt),
          )
          .unique();
        if (!existing) {
          await ctx.db.insert("publicationBatches", {
            ...publication,
            observedAt: finishedAt,
          });
        }
      }
      if (metadata) {
        for (const entry of metadata) {
          const [latestSnapshot] = await ctx.db
            .query("metadataSnapshots")
            .withIndex("by_dataset_observed", (q) => q.eq("dataset", entry.dataset))
            .order("desc")
            .take(1);
          if (!latestSnapshot) {
            // First observation per dataset is the baseline: no before side
            // exists, so nothing is claimed to have changed.
            await ctx.db.insert("metadataSnapshots", {
              ...entry,
              observedAt: finishedAt,
              baseline: true,
              diffs: [],
            });
          } else {
            const diffs = METADATA_FIELDS.filter((field) => latestSnapshot[field] !== entry[field]).map(
              (field) => ({ field, before: latestSnapshot[field] ?? null, after: entry[field] ?? null }),
            );
            // Identical documentation stores nothing — the watch is evidence
            // of change, not a log of polling.
            if (diffs.length) {
              await ctx.db.insert("metadataSnapshots", {
                ...entry,
                observedAt: finishedAt,
                baseline: false,
                diffs,
              });
            }
          }
        }
      }
      const latest = await latestObservation(ctx);
      if (!samePair(latest, result)) {
        await ctx.db.insert("observations", {
          checkedAt: finishedAt,
          contracts: result.contracts,
          payments: result.payments,
        });
        const extra = await ctx.db
          .query("observations")
          .withIndex("by_checkedAt")
          .order("desc")
          .take(HISTORY_LIMIT + 1);
        for (const row of extra.slice(HISTORY_LIMIT)) {
          await ctx.db.delete(row._id);
        }
      }
    }
    if (!result) return "failed" as const;
    return wasFailed ? ("recovered" as const) : ("ok" as const);
  },
});
