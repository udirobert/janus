import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = (import.meta as any).glob("../convex/**/*.ts");
const KEY = "test-moderation-key";

const base = {
  targetType: "vendor" as const,
  targetLabel: "Vendor Label",
  kind: "context" as const,
  name: "A reader",
};

describe("annotations.recentApproved", () => {
  it("returns approved notes across targets, newest first, with link metadata", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("JANUS_MODERATION_KEY", KEY);

    await t.mutation(api.annotations.submit, {
      ...base, targetKey: "VENDOR ONE",
      body: "First note, submitted earlier, with enough characters.",
    });
    await new Promise((r) => setTimeout(r, 5));
    await t.mutation(api.annotations.submit, {
      ...base, targetKey: "VENDOR TWO",
      body: "Second note, submitted later, with enough characters.",
    });
    await t.mutation(api.annotations.submit, {
      ...base, targetKey: "VENDOR THREE",
      body: "Third note that will stay pending — must not appear here.",
    });

    const pending = await t.query(api.annotations.listPending, { key: KEY });
    // approve the first two only
    for (const p of pending.slice(0, 2)) {
      await t.mutation(api.annotations.moderate, { key: KEY, id: p.id, decision: "approved" });
    }

    const feed = await t.query(api.annotations.recentApproved, {});
    expect(feed).toHaveLength(2);
    expect(feed[0].targetKey).toBe("VENDOR TWO"); // newest first
    expect(feed[1].targetKey).toBe("VENDOR ONE");
    expect(feed[0].targetLabel).toBe("Vendor Label");
    expect(feed.every((f) => f.body.length > 0 && f.name.length > 0)).toBe(true);
  });

  it("is empty when nothing is approved", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.annotations.recentApproved, {})).toHaveLength(0);
  });
});

describe("annotations.approvedCounts", () => {
  it("aggregates approved counts per target and ignores pending", async () => {
    const t = convexTest(schema, modules);
    vi.stubEnv("JANUS_MODERATION_KEY", KEY);
    const note = (key: string, body: string) => t.mutation(api.annotations.submit, {
      ...base, targetKey: key, body,
    });
    await note("VENDOR A", "First approved note for vendor A, long enough.");
    await note("VENDOR A", "Second approved note for vendor A, long enough.");
    await note("VENDOR B", "One approved note for vendor B, long enough.");
    await note("VENDOR C", "This one stays pending and must not be counted.");

    const pending = await t.query(api.annotations.listPending, { key: KEY });
    for (const p of pending.slice(0, 3)) {
      await t.mutation(api.annotations.moderate, { key: KEY, id: p.id, decision: "approved" });
    }
    const counts = await t.query(api.annotations.approvedCounts, {});
    const map = Object.fromEntries(counts.map((c) => [c.targetKey, c.count]));
    expect(map["VENDOR A"]).toBe(2);
    expect(map["VENDOR B"]).toBe(1);
    expect(map["VENDOR C"]).toBeUndefined();
  });
});
