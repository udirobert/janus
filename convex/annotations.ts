import { v } from "convex/values";
import { env, mutation, query } from "./_generated/server";

/**
 * Reader annotations — the corrections-and-context layer a static site cannot
 * have. Anyone may write a note beside a vendor or contract; nothing becomes
 * public until a moderator approves it, so the public record stays clean
 * without needing accounts. Visibility is the moderation wall: the worst a
 * spammer can do is fill a queue nobody reads.
 *
 * The queue itself is capped: if too many notes await review, submission
 * closes with an honest message rather than pretending the flood was accepted.
 */

const targetType = v.union(v.literal("vendor"), v.literal("contract"));
const kind = v.union(
  v.literal("context"),
  v.literal("correction"),
  v.literal("question"),
);

const MAX_PENDING = 100;
const MIN_BODY = 20;
const MAX_BODY = 2000;
const MAX_NAME = 60;
const MAX_KEY = 200;
const MAX_EVIDENCE = 300;

const annotationView = v.object({
  id: v.id("annotations"),
  kind,
  body: v.string(),
  evidence: v.optional(v.string()),
  name: v.string(),
  submittedAt: v.number(),
});

function clean(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** Public: approved notes for one target, newest first. Reactive — the live moment. */
export const listApproved = query({
  args: { targetType, targetKey: v.string() },
  returns: v.array(annotationView),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("annotations")
      .withIndex("by_target", (q) =>
        q.eq("targetType", args.targetType).eq("targetKey", args.targetKey),
      )
      .collect();
    return rows
      .filter((r) => r.status === "approved")
      .sort((a, b) => b.submittedAt - a.submittedAt)
      .slice(0, 50)
      .map((r) => ({
        id: r._id,
        kind: r.kind,
        body: r.body,
        evidence: r.evidence,
        name: r.name,
        submittedAt: r.submittedAt,
      }));
  },
});


const feedView = v.object({
  id: v.id("annotations"),
  targetType,
  targetKey: v.string(),
  targetLabel: v.string(),
  kind,
  body: v.string(),
  evidence: v.optional(v.string()),
  name: v.string(),
  submittedAt: v.number(),
});

/** Public: latest approved notes across the whole ledger — the live pulse. */
export const recentApproved = query({
  args: {},
  returns: v.array(feedView),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("annotations")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .collect();
    return rows
      .sort((a, b) => b.submittedAt - a.submittedAt)
      .slice(0, 10)
      .map((r) => ({
        id: r._id,
        targetType: r.targetType,
        targetKey: r.targetKey,
        targetLabel: r.targetLabel,
        kind: r.kind,
        body: r.body,
        evidence: r.evidence,
        name: r.name,
        submittedAt: r.submittedAt,
      }));
  },
});

/** Public: how many notes await review — the queue is part of the public record. */
export const pendingCount = query({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("annotations")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    return rows.length;
  },
});


/**
 * Public moderation ledger: counts and decision metadata, never rejected text.
 * Reads are bounded; if a deployment ever passes 1,000 rows in a status the
 * capped flag tells the UI to say "at least" rather than pretend precision.
 */
export const moderationSummary = query({
  args: {},
  returns: v.object({
    pending: v.number(),
    approved: v.number(),
    rejected: v.number(),
    capped: v.boolean(),
    events: v.array(v.object({
      id: v.id("annotations"),
      decision: v.union(v.literal("approved"), v.literal("rejected")),
      targetType,
      targetLabel: v.string(),
      kind,
      moderatedAt: v.number(),
    })),
  }),
  handler: async (ctx) => {
    const readStatus = async (status: "pending" | "approved" | "rejected") =>
      ctx.db
        .query("annotations")
        .withIndex("by_status", (q) => q.eq("status", status))
        .take(1000);
    const [pendingRows, approvedRows, rejectedRows] = await Promise.all([
      readStatus("pending"),
      readStatus("approved"),
      readStatus("rejected"),
    ]);
    const events = [...approvedRows, ...rejectedRows]
      .filter((r) => typeof r.moderatedAt === "number")
      .sort((a, b) => (b.moderatedAt ?? 0) - (a.moderatedAt ?? 0))
      .slice(0, 8)
      .map((r) => ({
        id: r._id,
        decision: r.status as "approved" | "rejected",
        targetType: r.targetType,
        targetLabel: r.targetLabel,
        kind: r.kind,
        moderatedAt: r.moderatedAt as number,
      }));
    return {
      pending: pendingRows.length,
      approved: approvedRows.length,
      rejected: rejectedRows.length,
      capped: [pendingRows, approvedRows, rejectedRows].some((rows) => rows.length === 1000),
      events,
    };
  },
});

/** Public: approved-note counts per target — powers the badges in the vendor list. */
export const approvedCounts = query({
  args: {},
  returns: v.array(v.object({
    targetType,
    targetKey: v.string(),
    count: v.number(),
  })),
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("annotations")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .collect();
    const counts = new Map<string, { targetType: "vendor" | "contract"; targetKey: string; count: number }>();
    for (const r of rows) {
      const id = `${r.targetType}:${r.targetKey}`;
      const existing = counts.get(id);
      if (existing) existing.count += 1;
      else counts.set(id, { targetType: r.targetType, targetKey: r.targetKey, count: 1 });
    }
    return [...counts.values()];
  },
});

/** Public: submit a note. It enters the review queue; it is not public yet. */
export const submit = mutation({
  args: {
    targetType,
    targetKey: v.string(),
    targetLabel: v.string(),
    kind,
    body: v.string(),
    evidence: v.optional(v.string()),
    name: v.optional(v.string()),
    honeypot: v.optional(v.string()),
  },
  returns: v.union(v.literal("queued"), v.literal("full")),
  handler: async (ctx, args) => {
    // Bots fill hidden fields; humans never see them. Silently accept-and-drop
    // so a bot can't tell it was filtered.
    if (args.honeypot) return "queued";

    const targetKey = clean(args.targetKey);
    const body = args.body.trim();
    const evidence = clean(args.evidence ?? "");
    const name = clean(args.name ?? "").slice(0, MAX_NAME) || "A reader";

    if (!targetKey || targetKey.length > MAX_KEY) {
      throw new Error("This note is not attached to a valid ledger entry.");
    }
    if (body.length < MIN_BODY) {
      throw new Error(
        `Too short to be useful — say a little more (at least ${MIN_BODY} characters).`,
      );
    }
    if (body.length > MAX_BODY) {
      throw new Error(`Too long — keep it under ${MAX_BODY} characters.`);
    }
    if (evidence.length > MAX_EVIDENCE) {
      throw new Error(`Evidence/source is too long — keep it under ${MAX_EVIDENCE} characters.`);
    }

    const pending = await ctx.db
      .query("annotations")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    if (pending.length >= MAX_PENDING) return "full";

    await ctx.db.insert("annotations", {
      targetType: args.targetType,
      targetKey,
      targetLabel: clean(args.targetLabel).slice(0, MAX_KEY) || targetKey,
      kind: args.kind,
      body,
      evidence: evidence || undefined,
      name,
      status: "pending",
      submittedAt: Date.now(),
    });
    return "queued";
  },
});

const pendingView = v.object({
  id: v.id("annotations"),
  targetType,
  targetKey: v.string(),
  targetLabel: v.string(),
  kind,
  body: v.string(),
  evidence: v.optional(v.string()),
  name: v.string(),
  submittedAt: v.number(),
});

function checkKey(key: string) {
  const expected = env.JANUS_MODERATION_KEY;
  if (!expected) throw new Error("Moderation is not configured on this deployment.");
  if (key !== expected) throw new Error("Wrong moderation key.");
}

/** Moderation: list the queue, oldest first. Key-gated. */
export const listPending = query({
  args: { key: v.string() },
  returns: v.array(pendingView),
  handler: async (ctx, args) => {
    checkKey(args.key);
    const rows = await ctx.db
      .query("annotations")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    return rows
      .sort((a, b) => a.submittedAt - b.submittedAt)
      .map((r) => ({
        id: r._id,
        targetType: r.targetType,
        targetKey: r.targetKey,
        targetLabel: r.targetLabel,
        kind: r.kind,
        body: r.body,
        evidence: r.evidence,
        name: r.name,
        submittedAt: r.submittedAt,
      }));
  },
});

/** Moderation: approve or reject one note. Key-gated. */
export const moderate = mutation({
  args: {
    key: v.string(),
    id: v.id("annotations"),
    decision: v.union(v.literal("approved"), v.literal("rejected")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    checkKey(args.key);
    const row = await ctx.db.get(args.id);
    if (!row) throw new Error("That note no longer exists.");
    if (row.status !== "pending") return null; // already decided — idempotent
    await ctx.db.patch(args.id, {
      status: args.decision,
      moderatedAt: Date.now(),
    });
    return null;
  },
});
