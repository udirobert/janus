import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const sourceReading = v.object({ rows: v.number(), updatedAt: v.number() });

export default defineSchema({
  // Singleton keyed 'portal': the one in-flight / last-requested portal check.
  checks: defineTable({
    key: v.literal("portal"),
    startedAt: v.number(),
    state: v.union(v.literal("checking"), v.literal("ok"), v.literal("failed")),
    finishedAt: v.union(v.null(), v.number()),
    // Outcome of the last completed check, kept across the next check's
    // 'checking' state so a success after a failure can be reported as a
    // recovery.
    lastFinishedState: v.optional(v.union(v.literal("ok"), v.literal("failed"))),
  }).index("by_key", ["key"]),

  // One row per *changed* portal reading — identical readings are not stored.
  observations: defineTable({
    checkedAt: v.number(),
    contracts: sourceReading,
    payments: sourceReading,
  }).index("by_checkedAt", ["checkedAt"]),

  // Reader annotations — moderated context/correction notes beside ledger entries.
  annotations: defineTable({
    targetType: v.union(v.literal("vendor"), v.literal("contract")),
    targetKey: v.string(),
    targetLabel: v.string(),
    kind: v.union(v.literal("context"), v.literal("correction"), v.literal("question")),
    body: v.string(),
    name: v.string(),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    submittedAt: v.number(),
    moderatedAt: v.optional(v.number()),
  })
    .index("by_target", ["targetType", "targetKey"])
    .index("by_status", ["status"]),
});
