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
  }).index("by_key", ["key"]),

  // One row per *changed* portal reading — identical readings are not stored.
  observations: defineTable({
    checkedAt: v.number(),
    contracts: sourceReading,
    payments: sourceReading,
  }).index("by_checkedAt", ["checkedAt"]),
});
