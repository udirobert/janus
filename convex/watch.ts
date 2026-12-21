import { v } from "convex/values";
import {
  internalAction,
  internalMutation,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { readPortal } from "../docs/portal.js";
import { reportEvent } from "./sentry.js";

const COOLDOWN_MS = 5 * 60 * 1000;
const HISTORY_LIMIT = 6;

const sourceReading = v.object({ rows: v.number(), updatedAt: v.number() });
const readingPair = v.object({ contracts: sourceReading, payments: sourceReading });

type Reading = { rows: number; updatedAt: number };
type Pair = { contracts: Reading; payments: Reading };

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
 * Shared starter for the public mutation and the cron tick. One check per
 * 5 minutes globally, regardless of who asks: on cooldown returns false,
 * otherwise upserts the singleton to 'checking' and schedules the poll.
 * A mutation body is a transaction, so the throttle is atomic. The cooldown
 * keys off startedAt only — a 'checking' row older than the window is a
 * stalled check, and `finish` already ignores results that aren't the
 * active startedAt, so re-arming is safe.
 */
async function startCheck(ctx: MutationCtx): Promise<boolean> {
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
  await ctx.scheduler.runAfter(0, internal.watch.poll, { startedAt: now });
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
    return {
      check: check
        ? { startedAt: check.startedAt, state: check.state, finishedAt: check.finishedAt }
        : null,
      history: history.map(({ checkedAt, contracts, payments }) => ({
        checkedAt,
        contracts,
        payments,
      })),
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
  handler: (ctx) => startCheck(ctx),
});

/**
 * Internal: perform the actual portal read off the mutation transaction.
 * Only readPortal's own errors become a failed check. The outcome is
 * recorded before the best-effort Sentry delivery so a Sentry outage can
 * never leave a check stuck 'checking' or alter its status.
 */
export const poll = internalAction({
  args: { startedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { startedAt }) => {
    let result: Pair | null = null;
    try {
      result = await readPortal();
    } catch {
      result = null;
    }
    const outcome = await ctx.runMutation(internal.watch.finish, { startedAt, result });
    // Best-effort and isolated from status: one event on failure, one when a
    // later check recovers. Quiet runs send nothing.
    if (outcome === "failed") await reportEvent("Chicago source check failed");
    else if (outcome === "recovered") {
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
  args: { startedAt: v.number(), result: v.union(readingPair, v.null()) },
  returns: v.union(
    v.literal("stale"),
    v.literal("failed"),
    v.literal("ok"),
    v.literal("recovered"),
  ),
  handler: async (ctx, { startedAt, result }) => {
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
