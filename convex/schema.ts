import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const sourceReading = v.object({ rows: v.number(), updatedAt: v.number() });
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

  // Compact publication deltas: what the live payments portal created or revised
  // since the previous watermark. This is a watchdog feed, not a row mirror.
  publicationBatches: defineTable({
    dataset: v.literal("payments"),
    observedAt: v.number(),
    sinceUpdatedAt: v.number(),
    untilUpdatedAt: v.number(),
    maxRowUpdatedAt: v.union(v.null(), v.number()),
    rows: v.number(),
    dollars: v.number(),
    newRows: v.number(),
    newDollars: v.number(),
    dvRows: v.number(),
    dvDollars: v.number(),
    // Optional for batches written before non-DV evidence enrichment; new
    // ingestion and the one-shot backfill populate all three together.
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
  }).index("by_dataset_until", ["dataset", "untilUpdatedAt"]),

  // Source documentation watch: one snapshot per dataset per *change* in the
  // publisher's own documentation fields (description/methodology text, column
  // definitions, tags, custom fields). The first snapshot per dataset is the
  // baseline — later rows carry exact before/after diffs. Append-only evidence;
  // volatile operational fields are excluded because the row-count watch owns
  // those.
  metadataSnapshots: defineTable({
    dataset: v.union(v.literal("contracts"), v.literal("payments")),
    observedAt: v.number(),
    baseline: v.boolean(),
    description: v.string(),
    category: v.string(),
    attribution: v.string(),
    tagsJson: v.string(),
    customFieldsJson: v.string(),
    columnsJson: v.string(),
    diffs: v.array(
      v.object({
        field: v.string(),
        before: v.union(v.null(), v.string()),
        after: v.union(v.null(), v.string()),
      }),
    ),
  }).index("by_dataset_observed", ["dataset", "observedAt"]),

  // Reader annotations — moderated context/correction notes beside ledger entries.
  annotations: defineTable({
    targetType: v.union(v.literal("vendor"), v.literal("contract")),
    targetKey: v.string(),
    targetLabel: v.string(),
    kind: v.union(v.literal("context"), v.literal("correction"), v.literal("question")),
    body: v.string(),
    evidence: v.optional(v.string()),
    name: v.string(),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    submittedAt: v.number(),
    moderatedAt: v.optional(v.number()),
  })
    .index("by_target", ["targetType", "targetKey"])
    .index("by_status", ["status"]),
});
