import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { readPortal, datasets } from "../docs/portal.js";
import { compareSource, compareReading } from "../docs/watch.js";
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
    expect(c.updatedLabel).toBe("No later update reported");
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

  it("rejects malformed DSN paths and URL components", () => {
    const k = "0123456789abcdef0123456789abcdef";
    const h = "o42.ingest.us.sentry.io";
    expect(parseDsn(`https://${k}@${h}/987/extra`)).toBeNull();
    expect(parseDsn(`https://${k}@${h}/`)).toBeNull();
    expect(parseDsn(`https://${k}:pw@${h}/987`)).toBeNull();
    expect(parseDsn(`https://${k}@${h}:8443/987`)).toBeNull();
    expect(parseDsn(`https://${k}@${h}/987?x=1`)).toBeNull();
    expect(parseDsn(`https://${k}@${h}/987#frag`)).toBeNull();
    expect(parseDsn(`https://${k}@${h}/987/`)).not.toBeNull(); // trailing slash ok
  });
});

describe("convex watcher", () => {
  beforeEach(() => {
    delete process.env.SENTRY_DSN;
    // Fake timers must be active before anything is scheduled.
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /**
   * Drain the scheduler: fires the runAfter(0) poll timer and waits for the
   * action to finish. advanceTimersByTime(10) never reaches readPortal's
   * 12s abort timeout.
   */
  const runOnce = async (t: ReturnType<typeof convexTest>) => {
    await t.finishAllScheduledFunctions(() => vi.advanceTimersByTime(10));
  };
  const pastCooldown = () => vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 1);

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
    pastCooldown();
    expect(await t.mutation(api.watch.requestCheck)).toBe(true);
  });

  it("re-arms after a stalled check that never finished", async () => {
    const t = convexTest(schema, modules);
    // A check that started >5min ago but never got a finish (action died).
    await t.run(async (ctx) => {
      await ctx.db.insert("checks", {
        key: "portal",
        startedAt: Date.now() - 300_001,
        state: "checking",
        finishedAt: null,
      });
    });
    mockPortal(base);
    expect(await t.mutation(api.watch.requestCheck)).toBe(true);
    await runOnce(t);
    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("ok");
    expect(s.history).toHaveLength(1);
  });

  it("stores only changed observations and caps history at 6", async () => {
    const t = convexTest(schema, modules);
    mockPortal(base);
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect(await t.mutation(internal.watch.tick)).toBe(false); // cooldown
    // same reading again after cooldown -> no duplicate row
    pastCooldown();
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect((await t.query(api.watch.status)).history).toHaveLength(1);
    // equal rows but newer updatedAt counts as a change
    pastCooldown();
    mockPortal({ ...base, contracts: { ...base.contracts, updatedAt: 1_760_000_999 } });
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect((await t.query(api.watch.status)).history).toHaveLength(2);
    // seven more changed readings -> capped at 6
    for (let i = 0; i < 7; i++) {
      pastCooldown();
      mockPortal({ ...base, payments: { ...base.payments, rows: String(498200 + i) } });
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
    pastCooldown();
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("failed");
    expect(s.history).toHaveLength(1); // previous good reading retained
  });

  it("records failure before the Sentry call, sends one sanitized event, isolates delivery", async () => {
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

  it("verify action sends a verification event through the same path, and reports false without a DSN", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    const t = convexTest(schema, modules);
    const portal = mockPortal(base);
    expect(await t.action(internal.sentry.verify)).toBe(true);
    expect(portal.sentryCalls).toHaveLength(1);
    expect(portal.sentryCalls[0].body).toContain("Janus Sentry verification event");

    delete process.env.SENTRY_DSN;
    expect(await t.action(internal.sentry.verify)).toBe(false);
  });

  it("stays quiet on a normal success, then reports one failure and one recovery", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    const t = convexTest(schema, modules);

    const quiet = mockPortal(base);
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect(quiet.sentryCalls).toHaveLength(0); // success with no prior failure: no event

    const failing = mockPortal({ contracts: { fail: true }, payments: { fail: true } });
    pastCooldown();
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect(failing.sentryCalls).toHaveLength(1);
    expect(failing.sentryCalls[0].body).toContain("Chicago source check failed");
    expect(failing.sentryCalls[0].body).toContain('"level":"error"');

    const recovered = mockPortal(base);
    pastCooldown();
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect(recovered.sentryCalls).toHaveLength(1);
    expect(recovered.sentryCalls[0].body).toContain("Chicago source check recovered");
    expect(recovered.sentryCalls[0].body).toContain('"level":"info"');
    expect((await t.query(api.watch.status)).check?.state).toBe("ok");

    // A second success in a row is quiet again.
    const stillQuiet = mockPortal(base);
    pastCooldown();
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect(stillQuiet.sentryCalls).toHaveLength(0);
  });

  it("logs instead of silently disabling reporting when the DSN is set but unrecognized", async () => {
    // A legacy DSN host (no .ingest) is the realistic misconfiguration.
    process.env.SENTRY_DSN = "https://0123456789abcdef0123456789abcdef@o42.sentry.io/987";
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const t = convexTest(schema, modules);
      const portal = mockPortal({ contracts: { fail: true }, payments: { fail: true } });
      await t.mutation(internal.watch.tick);
      await runOnce(t);
      expect(portal.sentryCalls).toHaveLength(0);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(String(spy.mock.calls[0][0])).toContain("SENTRY_DSN");
      expect((await t.query(api.watch.status)).check?.state).toBe("failed");
    } finally {
      spy.mockRestore();
    }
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

describe("browser shared-feed rendering (stubbed ConvexClient)", () => {
  const meta = {
    retrieved_at: "2026-12-21T02:04:12+00:00",
    sources: {
      contracts: { dataset: "rsxa-ify5", rows: 189643 },
      payments: { dataset: "s4vu-giwb", rows: 498131 },
    },
  };
  const obs = (checkedAt: number, crows: number, prows: number) => ({
    checkedAt,
    contracts: { rows: crows, updatedAt: 1_760_000_000_000 },
    payments: { rows: prows, updatedAt: 1_760_000_100_000 },
  });

  function makeEl(id: string): any {
    const set = new Set<string>();
    const el: any = {
      id,
      textContent: "",
      innerHTML: "",
      disabled: false,
      href: "",
      _q: {} as Record<string, any>,
      _handlers: {} as Record<string, Function>,
      classList: {
        add: (c: string) => set.add(c),
        remove: (c: string) => set.delete(c),
        toggle: (c: string, v?: boolean) => (v ? set.add(c) : set.delete(c)),
        contains: (c: string) => set.has(c),
      },
      querySelector: (sel: string) => (el._q[sel] ??= makeEl(id + sel)),
      addEventListener: (ev: string, fn: Function) => { el._handlers[ev] = fn; },
    };
    return el;
  }

  function fakeDom(convexUrl: string) {
    const ids = [
      "source-watch", "watch-check", "watch-status", "watch-built",
      "watch-src-contracts", "watch-src-payments", "watch-shared",
      "watch-shared-state", "watch-last-good", "watch-history", "watch-history-list",
    ];
    const els: Record<string, any> = {};
    for (const id of ids) els[id] = makeEl(id);
    const metaEl = { content: convexUrl };
    const doc = {
      getElementById: (id: string) => els[id] ?? null,
      querySelector: (sel: string) => (sel === 'meta[name="janus-convex-url"]' ? metaEl : null),
      createElement: (_tag: string) => {
        const s: any = {};
        queueMicrotask(() => s.onload?.());
        return s;
      },
      head: { appendChild: (_s: any) => {} },
    };
    return { doc, els };
  }

  const statsAndPortal = () =>
    vi.fn(async (input: any) => {
      const url = String(input);
      const ok = (body: any) => ({ ok: true, json: async () => body }) as Response;
      if (url === "data/stats.json") return ok({ meta });
      if (url.includes("resource/rsxa-ify5")) return ok([{ rows: "189643" }]);
      if (url.includes("api/views/rsxa-ify5")) return ok({ id: "rsxa-ify5", rowsUpdatedAt: 1_760_000_000 });
      if (url.includes("resource/s4vu-giwb")) return ok([{ rows: "498131" }]);
      if (url.includes("api/views/s4vu-giwb")) return ok({ id: "s4vu-giwb", rowsUpdatedAt: 1_760_000_100 });
      throw new Error("unexpected fetch: " + url);
    });

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete (globalThis as any).document;
    delete (globalThis as any).window;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("renders history latest-first with source times, recovers to direct checks on error", async () => {
    const { doc, els } = fakeDom("https://example.convex.cloud");
    (globalThis as any).document = doc;
    vi.stubGlobal("fetch", statsAndPortal());

    const updates: Function[] = [];
    let errCb: Function | undefined;
    const fakeClient = {
      onUpdate: (_n: string, _a: any, cb: Function, onError?: Function) => {
        updates.push(cb);
        errCb = onError;
      },
      mutation: vi.fn(async () => true),
      close: vi.fn(),
    };
    (globalThis as any).window = { convex: { ConvexClient: function () { return fakeClient; } } };

    await import("../docs/watch.js");
    await Promise.resolve();
    expect(els["watch-status"].textContent).not.toContain("unavailable");
    expect(els["watch-shared-state"].textContent).toContain("Connecting");

    // Subscription delivers a failed check + two observations, newest first.
    updates[0]({
      check: { startedAt: 1_700_000_100_000, state: "failed", finishedAt: 1_700_000_120_000 },
      history: [obs(1_700_000_100_000, 190000, 498200), obs(1_600_000_000_000, 189643, 498131)],
    });
    expect(els["watch-shared-state"].textContent).toContain("failed");
    expect(els["watch-shared-state"].textContent).toContain("previous good reading");
    expect(els["watch-last-good"].textContent).toContain("First observed");
    const items = els["watch-history-list"].innerHTML;
    expect(items.indexOf("190,000")).toBeLessThan(items.indexOf("189,643"));
    expect(items).toContain("source"); // per-source update timestamps visible
    expect(els["watch-src-contracts"].querySelector(".watch-now").textContent).toContain("recorded");
    expect(els["watch-src-contracts"].querySelector(".watch-now").textContent).not.toContain("rows now");

    // Check now -> shared request accepted.
    await els["watch-check"]._handlers.click();
    expect(fakeClient.mutation).toHaveBeenCalledWith("watch:requestCheck", {});
    expect(els["watch-status"].textContent).toContain("accepted");

    // Subscription error -> drop the client, fall back to direct check.
    errCb!();
    expect(els["watch-shared-state"].textContent).toContain("disconnected");
    await els["watch-check"]._handlers.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(els["watch-status"].textContent).toContain("row counts still match");
    expect(els["watch-src-contracts"].querySelector(".watch-now").textContent).toContain("rows now");
  });
});
