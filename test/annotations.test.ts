import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { convexTest } from "convex-test";
import { api } from "../convex/_generated/api";
import schema from "../convex/schema";

const modules = (import.meta as any).glob("../convex/**/*.ts");

const KEY = "test-moderation-key";

function setup() {
  const t = convexTest(schema, modules);
  vi.stubEnv("JANUS_MODERATION_KEY", KEY);
  return t;
}

const good = {
  targetType: "vendor" as const,
  targetKey: "MUNICIPAL EMPLOYEE PENSION FD",
  targetLabel: "Municipal Employee Pension Fd",
  kind: "context" as const,
  body: "These payments are statutory pension contributions the city must make by law, not procurement.",
  name: "A civic nerd",
};

describe("annotations.submit", () => {
  beforeEach(() => vi.unstubAllEnvs?.());
  afterEach(() => vi.unstubAllEnvs?.());

  it("queues a well-formed note as pending", async () => {
    const t = setup();
    const r = await t.mutation(api.annotations.submit, good);
    expect(r).toBe("queued");
    expect(await t.query(api.annotations.pendingCount, {})).toBe(1);
  });

  it("rejects bodies that are too short", async () => {
    const t = setup();
    await expect(
      t.mutation(api.annotations.submit, { ...good, body: "too short" }),
    ).rejects.toThrow(/Too short/);
    expect(await t.query(api.annotations.pendingCount, {})).toBe(0);
  });

  it("rejects bodies that are too long", async () => {
    const t = setup();
    await expect(
      t.mutation(api.annotations.submit, { ...good, body: "x".repeat(2001) }),
    ).rejects.toThrow(/Too long/);
  });

  it("silently accepts-and-drops honeypot submissions", async () => {
    const t = setup();
    const r = await t.mutation(api.annotations.submit, { ...good, honeypot: "bot filled me" });
    expect(r).toBe("queued"); // indistinguishable to the bot
    expect(await t.query(api.annotations.pendingCount, {})).toBe(0);
  });

  it("reports full when the queue cap is reached", async () => {
    const t = setup();
    for (let i = 0; i < 100; i++) {
      await t.mutation(api.annotations.submit, { ...good, body: `Note number ${i} with enough characters to pass.` });
    }
    const r = await t.mutation(api.annotations.submit, good);
    expect(r).toBe("full");
  });

  it("defaults the display name to 'A reader'", async () => {
    const t = setup();
    await t.mutation(api.annotations.submit, { ...good, name: undefined });
    const key = KEY;
    const pending = await t.query(api.annotations.listPending, { key });
    expect(pending[0].name).toBe("A reader");
  });

  it("stores optional evidence provenance with a note", async () => {
    const t = setup();
    await t.mutation(api.annotations.submit, {
      ...good,
      evidence: "  https://data.cityofchicago.org/d/s4vu-giwb   row example  ",
    });
    const pending = await t.query(api.annotations.listPending, { key: KEY });
    expect(pending[0].evidence).toBe("https://data.cityofchicago.org/d/s4vu-giwb row example");
    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[0].id, decision: "approved" });
    const approved = await t.query(api.annotations.listApproved, {
      targetType: "vendor", targetKey: good.targetKey,
    });
    expect(approved[0].evidence).toContain("data.cityofchicago.org");
  });

  it("rejects overlong evidence rather than silently truncating it", async () => {
    const t = setup();
    await expect(
      t.mutation(api.annotations.submit, { ...good, evidence: "x".repeat(301) }),
    ).rejects.toThrow(/Evidence\/source is too long/);
    expect(await t.query(api.annotations.pendingCount, {})).toBe(0);
  });
});

describe("annotations moderation", () => {
  it("approved notes appear in listApproved; pending and rejected do not", async () => {
    const t = setup();
    vi.stubEnv("JANUS_MODERATION_KEY", KEY);
    await t.mutation(api.annotations.submit, good);
    await t.mutation(api.annotations.submit, { ...good, body: "A second note with enough characters to pass validation." });

    // nothing public yet
    expect(await t.query(api.annotations.listApproved, {
      targetType: "vendor", targetKey: good.targetKey,
    })).toHaveLength(0);

    const pending = await t.query(api.annotations.listPending, { key: KEY });
    expect(pending).toHaveLength(2);

    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[0].id, decision: "approved" });
    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[1].id, decision: "rejected" });

    const approved = await t.query(api.annotations.listApproved, {
      targetType: "vendor", targetKey: good.targetKey,
    });
    expect(approved).toHaveLength(1);
    expect(approved[0].body).toBe(good.body);
    expect(await t.query(api.annotations.pendingCount, {})).toBe(0);
  });

  it("scopes approved notes to their exact target", async () => {
    const t = setup();
    vi.stubEnv("JANUS_MODERATION_KEY", KEY);
    await t.mutation(api.annotations.submit, good);
    const pending = await t.query(api.annotations.listPending, { key: KEY });
    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[0].id, decision: "approved" });

    expect(await t.query(api.annotations.listApproved, {
      targetType: "vendor", targetKey: "SOME OTHER VENDOR",
    })).toHaveLength(0);
    expect(await t.query(api.annotations.listApproved, {
      targetType: "contract", targetKey: good.targetKey,
    })).toHaveLength(0);
  });

  it("refuses moderation with a wrong key", async () => {
    const t = setup();
    vi.stubEnv("JANUS_MODERATION_KEY", KEY);
    await t.mutation(api.annotations.submit, good);
    await expect(t.query(api.annotations.listPending, { key: "wrong" })).rejects.toThrow(/Wrong moderation key/);
    const pending = await t.query(api.annotations.listPending, { key: KEY });
    await expect(
      t.mutation(api.annotations.moderate, { key: "wrong", id: pending[0].id, decision: "approved" }),
    ).rejects.toThrow(/Wrong moderation key/);
    // still pending — the bad-key attempt changed nothing
    expect(await t.query(api.annotations.pendingCount, {})).toBe(1);
  });

  it("is idempotent when moderating an already-decided note", async () => {
    const t = setup();
    vi.stubEnv("JANUS_MODERATION_KEY", KEY);
    await t.mutation(api.annotations.submit, good);
    const pending = await t.query(api.annotations.listPending, { key: KEY });
    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[0].id, decision: "rejected" });
    // a second, contradictory decision must not resurrect it
    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[0].id, decision: "approved" });
    expect(await t.query(api.annotations.listApproved, {
      targetType: "vendor", targetKey: good.targetKey,
    })).toHaveLength(0);
  });

  it("fails clearly when no moderation key is configured", async () => {
    const t = convexTest(schema, modules);
    vi.unstubAllEnvs?.();
    delete process.env.JANUS_MODERATION_KEY;
    await expect(t.query(api.annotations.listPending, { key: "anything" })).rejects.toThrow(/not configured/);
  });

  it("public moderation summary reports counts and metadata without note bodies", async () => {
    const t = setup();
    vi.stubEnv("JANUS_MODERATION_KEY", KEY);
    await t.mutation(api.annotations.submit, good);
    await t.mutation(api.annotations.submit, {
      ...good,
      targetKey: "ANOTHER VENDOR",
      targetLabel: "Another Vendor",
      body: "This second note has enough characters and will be rejected.",
    });
    await t.mutation(api.annotations.submit, {
      ...good,
      targetKey: "PENDING VENDOR",
      targetLabel: "Pending Vendor",
      body: "This third note has enough characters and remains pending.",
    });
    const pending = await t.query(api.annotations.listPending, { key: KEY });
    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[0].id, decision: "approved" });
    await t.mutation(api.annotations.moderate, { key: KEY, id: pending[1].id, decision: "rejected" });

    const summary = await t.query(api.annotations.moderationSummary, {});
    expect(summary).toMatchObject({ approved: 1, rejected: 1, pending: 1, capped: false });
    expect(summary.events).toHaveLength(2);
    expect(summary.events.map((e) => e.decision).sort()).toEqual(["approved", "rejected"]);
    for (const event of summary.events) {
      expect(Object.keys(event).sort()).toEqual([
        "decision", "id", "kind", "moderatedAt", "targetLabel", "targetType",
      ]);
      expect(event).not.toHaveProperty("body");
      expect(event).not.toHaveProperty("name");
    }
  });
});
