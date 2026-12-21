import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { readPortal, datasets } from "../docs/portal.js";
import { compareSource, compareReading, observationsDiffer } from "../docs/watch.js";
import { parseDsn } from "../convex/sentry";

// convex-test requires the glob to include the _generated directory.
const modules = (import.meta as any).glob("../convex/**/*.ts");

const SITE = "https://data.cityofchicago.org";
const VALID_DSN = "https://0123456789abcdef0123456789abcdef@o42.ingest.us.sentry.io/987";

/** Fetch mock over the two Socrata endpoints (+ optional Sentry spy). */
function mockPortal(opts: {
  contracts?: { rows: string; updatedAt: number } | { fail: true } | { badRows?: string; badId?: boolean };
  payments?: { rows: string; updatedAt: number } | { fail: true } | { badRows?: string; badId?: boolean };
  sentryFail?: boolean;
}) {
  const calls: { url: string; body?: string }[] = [];
  const fn = vi.fn(async (input: any, init?: any) => {
    const url = String(input);
    const ok = (body: any, status = 200) =>
      ({ ok: status < 400, status, json: async () => body }) as Response;
    for (const name of Object.keys(datasets)) {
      const id = (datasets as any)[name];
      const spec: any = (opts as any)[name];
      if (url === `${SITE}/resource/${id}.json?%24select=count%28%2A%29%20as%20rows`) {
        if (spec?.fail) throw new Error("network down");
        if (spec?.badRows !== undefined) return ok([{ rows: spec.badRows }]);
        return ok([{ rows: spec?.rows ?? "100" }]);
      }
      if (url === `${SITE}/api/views/${id}.json`) {
        if (spec?.fail) throw new Error("network down");
        return ok({ id: spec?.badId ? "xxxx-0000" : id, rowsUpdatedAt: spec?.updatedAt ?? 1_700_000_000 });
      }
    }
    if (url.includes("/envelope/")) {
      calls.push({ url, body: init?.body });
      if (opts.sentryFail) throw new Error("sentry unreachable");
      return ok({}, 200);
    }
    throw new Error("unexpected fetch: " + url);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, sentryCalls: calls };
}

const base = {
  contracts: { rows: "189643", updatedAt: 1_760_000_000 },
  payments: { rows: "498131", updatedAt: 1_760_000_100 },
};

describe("readPortal", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns both sources' row counts and update times", async () => {
    mockPortal(base);
    const r = await readPortal();
    expect(r.contracts).toEqual({ rows: 189643, updatedAt: 1_760_000_000_000 });
    expect(r.payments).toEqual({ rows: 498131, updatedAt: 1_760_000_100_000 });
  });

  it("rejects malformed row counts", async () => {
    mockPortal({ ...base, contracts: { badRows: "12a" } });
    await expect(readPortal()).rejects.toThrow("Invalid source");
  });

  it("rejects metadata for the wrong dataset id", async () => {
    mockPortal({ ...base, payments: { badId: true } });
    await expect(readPortal()).rejects.toThrow("Invalid source");
  });

  it("fails when either endpoint is unreachable", async () => {
    mockPortal({ ...base, payments: { fail: true } });
    await expect(readPortal()).rejects.toThrow();
  });
});

describe("compareSource / compareReading", () => {
  const meta = {
    retrieved_at: "2026-12-21T02:04:12+00:00",
    sources: {
      contracts: { dataset: "rsxa-ify5", rows: 189643 },
      payments: { dataset: "s4vu-giwb", rows: 498131 },
    },
  };
  const built = Date.parse(meta.retrieved_at);

  it("labels an identical row count as same", () => {
    const c = compareSource({ rows: 189643, updatedAt: built - 1000 }, 189643, built);
    expect(c.countLabel).toBe("Same row count");
    expect(c.newer).toBe(false);
  });

  it("labels signed deltas and post-build updates", () => {
    const c = compareSource({ rows: 190001, updatedAt: built + 60_000 }, 189643, built);
    expect(c.countLabel).toBe("+358 rows vs snapshot");
    expect(c.newer).toBe(true);
    expect(c.updatedLabel).toBe("Portal updated after build");
    const down = compareSource({ rows: 189000, updatedAt: built - 1 }, 189643, built);
    expect(down.countLabel).toBe("−643 rows vs snapshot");
  });

  it("compares per-source rows against snapshot meta", () => {
    const out = compareReading(
      { contracts: { rows: 189643, updatedAt: 0 }, payments: { rows: 499000, updatedAt: 0 } },
      meta,
    );
    expect(out.contracts.delta).toBe(0);
    expect(out.payments.delta).toBe(869);
  });

  it("treats same rows with different update times as changed", () => {
    const a = { contracts: { rows: 1, updatedAt: 5 }, payments: { rows: 2, updatedAt: 5 } };
    expect(observationsDiffer(a, { ...a, contracts: { rows: 1, updatedAt: 6 } })).toBe(true);
    expect(observationsDiffer(a, structuredClone(a))).toBe(false);
  });
});

describe("sentry envelope", () => {
  it("parses only hosted ingestion DSNs", () => {
    expect(parseDsn(VALID_DSN)).toMatchObject({ key: "0123456789abcdef0123456789abcdef" });
    expect(parseDsn("http://0123456789abcdef0123456789abcdef@o42.ingest.us.sentry.io/987")).toBeNull();
    expect(parseDsn("https://nothex@o42.ingest.us.sentry.io/987")).toBeNull();
    expect(parseDsn("https://0123456789abcdef0123456789abcdef@evil.example.com/987")).toBeNull();
    expect(parseDsn("https://0123456789abcdef0123456789abcdef@o42.ingest.us.sentry.io/abc")).toBeNull();
    expect(parseDsn(undefined)).toBeNull();
  });
});

describe("convex watcher", () => {
  beforeEach(() => {
    delete process.env.SENTRY_DSN;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /**
   * Run the poll a mutation scheduled. runAfter(0) sits on a real setTimeout
   * in convex-test; invoking the action directly exercises the same code path
   * (poll -> readPortal -> finish) without racing the event loop.
   */
  async function runOnce(t: ReturnType<typeof convexTest>) {
    const s = await t.query(api.watch.status);
    if (s.check?.state === "checking") {
      await t.action(internal.watch.poll, { startedAt: s.check.startedAt });
    }
  }

  it("starts empty, then serves sanitized status", async () => {
    const t = convexTest(schema, modules);
    expect(await t.query(api.watch.status)).toEqual({ check: null, history: [] });
    mockPortal(base);
    expect(await t.mutation(api.watch.requestCheck)).toBe(true);
    await runOnce(t);
    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("ok");
    expect(s.history).toHaveLength(1);
    expect(s.history[0]).toMatchObject({
      contracts: { rows: 189643 },
      payments: { rows: 498131 },
    });
    expect(Object.keys(s.history[0]).sort()).toEqual(["checkedAt", "contracts", "payments"]);
  });

  it("throttles duplicate requests atomically within 5 minutes", async () => {
    const t = convexTest(schema, modules);
    mockPortal(base);
    expect(await t.mutation(api.watch.requestCheck)).toBe(true);
    // in-flight check blocks a second request
    expect(await t.mutation(api.watch.requestCheck)).toBe(false);
    await runOnce(t);
    // finished but still inside the cooldown window
    expect(await t.mutation(api.watch.requestCheck)).toBe(false);
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    expect(await t.mutation(api.watch.requestCheck)).toBe(true);
  });

  it("stores only changed observations and caps history at 6", async () => {
    const t = convexTest(schema, modules);
    const portal = mockPortal(base);
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect(await t.mutation(internal.watch.tick)).toBe(false); // cooldown
    vi.useFakeTimers();
    // same reading again after cooldown -> no duplicate row
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect((await t.query(api.watch.status)).history).toHaveLength(1);
    // equal rows but newer updatedAt counts as a change
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    portal.fn.mockImplementation(async (input: any) => {
      const url = String(input);
      const ok = (body: any) => ({ ok: true, json: async () => body }) as Response;
      if (url.includes("api/views/rsxa-ify5")) return ok({ id: "rsxa-ify5", rowsUpdatedAt: 1_760_000_999 });
      if (url.includes("api/views/s4vu-giwb")) return ok({ id: "s4vu-giwb", rowsUpdatedAt: 1_760_000_100 });
      if (url.includes("resource/s4vu-giwb")) return ok([{ rows: "498131" }]);
      if (url.includes("resource/")) return ok([{ rows: "189643" }]);
      throw new Error("unexpected " + url);
    });
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect((await t.query(api.watch.status)).history).toHaveLength(2);
    // seven more changed readings -> capped at 6
    for (let i = 0; i < 7; i++) {
      vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
      const rows = String(498200 + i);
      portal.fn.mockImplementation(async (input: any) => {
        const url = String(input);
        const ok = (body: any) => ({ ok: true, json: async () => body }) as Response;
        if (url.includes("api/views/rsxa-ify5")) return ok({ id: "rsxa-ify5", rowsUpdatedAt: 1_760_000_999 });
        if (url.includes("api/views/s4vu-giwb")) return ok({ id: "s4vu-giwb", rowsUpdatedAt: 1_760_000_100 });
        if (url.includes("resource/s4vu-giwb")) return ok([{ rows }]);
        return ok([{ rows: "189643" }]);
      });
      expect(await t.mutation(internal.watch.tick)).toBe(true);
      await runOnce(t);
    }
    const s = await t.query(api.watch.status);
    expect(s.history).toHaveLength(6);
    expect(s.history[0].payments.rows).toBe(498206);
  });

  it("marks failure and preserves the last good observation", async () => {
    const t = convexTest(schema, modules);
    mockPortal(base);
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    mockPortal({ contracts: { fail: true }, payments: { fail: true } });
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("failed");
    expect(s.history).toHaveLength(1); // previous good reading retained
  });

  it("sends one sanitized Sentry event on failure and isolates its delivery", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    const t = convexTest(schema, modules);
    const portal = mockPortal({ contracts: { fail: true }, payments: { fail: true } });
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect((await t.query(api.watch.status)).check?.state).toBe("failed");
    expect(portal.sentryCalls).toHaveLength(1);
    const call = portal.sentryCalls[0];
    expect(call.url).toContain("o42.ingest.us.sentry.io/api/987/envelope/");
    expect(call.url).toContain("sentry_key=0123456789abcdef0123456789abcdef");
    expect(call.body).toContain("Chicago source check failed");
    expect(call.body).not.toContain("cityofchicago");
    expect(call.body).not.toContain("SENTRY_DSN");

    // A Sentry outage must not break status recording.
    const t2 = convexTest(schema, modules);
    mockPortal({ contracts: { fail: true }, payments: { fail: true }, sentryFail: true });
    await t2.mutation(internal.watch.tick);
    await runOnce(t2);
    expect((await t2.query(api.watch.status)).check?.state).toBe("failed");
  });

  it("records no Sentry event when DSN is unset", async () => {
    const t = convexTest(schema, modules);
    const portal = mockPortal({ contracts: { fail: true }, payments: { fail: true } });
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect(portal.sentryCalls).toHaveLength(0);
    expect((await t.query(api.watch.status)).check?.state).toBe("failed");
  });

  it("ignores a stale finish that is not the active check", async () => {
    const t = convexTest(schema, modules);
    mockPortal(base);
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    // a poll result with a different startedAt is discarded
    await t.mutation(internal.watch.finish, {
      startedAt: 1,
      result: { contracts: { rows: 1, updatedAt: 1 }, payments: { rows: 1, updatedAt: 1 } },
    });
    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("ok");
    expect(s.history).toHaveLength(1);
    expect(s.history[0].contracts.rows).toBe(189643);
  });
});
