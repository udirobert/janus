import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { readPortal, datasets, activeMarket } from "../docs/portal.js";
import { compareSource, compareReading } from "../docs/watch.js";
import { parseCronSlug, parseDsn } from "../convex/sentry";

// convex-test requires the glob to include the _generated directory.
const modules = (import.meta as any).glob("../convex/**/*.ts");

const SITE = activeMarket.sourceHost;
const VALID_DSN = "https://0123456789abcdef0123456789abcdef@o42.ingest.us.sentry.io/987";

type PublicationMock = {
  fail?: boolean;
  updatedRows?: string | null;
  updatedDollars?: string | null;
  createdRows?: string | null;
  createdDollars?: string | null;
  dvRows?: string | null;
  dvDollars?: string | null;
  nonDvRows?: string | null;
  nonDvDollars?: string | null;
  nonDvSampleRows?: any[];
  portalRows?: string | null;
  portalDollars?: string | null;
  maxUpdatedAt?: string | null;
  rows?: any[];
};

/** Fetch mock over the two Socrata endpoints (+ optional Sentry spy). */
function mockPortal(opts: {
  contracts?: { rows: string; updatedAt: number; view?: any } | { fail: true } | { badRows?: string; badId?: boolean };
  payments?: { rows: string; updatedAt: number; view?: any } | { fail: true } | { badRows?: string; badId?: boolean };
  publication?: PublicationMock;
  sentryFail?: boolean;
}) {
  const calls: { url: string; body?: string }[] = [];
  const cronCalls: { url: string; body?: string; method?: string }[] = [];
  const publicationCalls: string[] = [];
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
        return ok({ id: spec?.badId ? "xxxx-0000" : id, rowsUpdatedAt: spec?.updatedAt ?? 1_700_000_000, ...(spec?.view ?? {}) });
      }
    }
    if (url.startsWith(`${SITE}/resource/${datasets.payments}.json?`)) {
      publicationCalls.push(url);
      const pub = opts.publication ?? {};
      if (pub.fail) throw new Error("publication read down");
      const u = new URL(url);
      const select = u.searchParams.get("$select") ?? "";
      const where = u.searchParams.get("$where") ?? "";
      const dollars = (key: Exclude<keyof PublicationMock, "fail" | "rows" | "nonDvSampleRows">, fallback: string | null) => {
        const value = pub[key];
        return value !== undefined ? value : fallback;
      };
      if (select.includes(":id")) {
        if (where.includes("contract_number != 'DV'")) {
          return ok(pub.nonDvSampleRows ?? [
            {
              ":id": "row-two",
              ":created_at": "2026-12-21T09:31:36.595Z",
              ":updated_at": "2026-12-21T09:31:36.595Z",
              voucher_number: "PV2",
              amount: "31047.6",
              check_date: "12/15/2026",
              contract_number: "12345",
              department_name: "FINANCE",
              vendor_name: "EXAMPLE CONTRACTOR",
            },
          ]);
        }
        return ok(pub.rows ?? [
          {
            ":id": "row-one",
            ":created_at": "2026-12-21T09:31:36.595Z",
            ":updated_at": "2026-12-21T09:31:36.595Z",
            voucher_number: "PV1",
            amount: "3900",
            check_date: "12/15/2026",
            contract_number: "DV",
            vendor_name: "RICHARDS, KEVIN W",
          },
          {
            ":id": "row-two",
            ":created_at": "2026-12-21T09:31:36.595Z",
            ":updated_at": "2026-12-21T09:31:36.595Z",
            voucher_number: "PV2",
            amount: "31047.6",
            check_date: "12/15/2026",
            contract_number: "12345",
            department_name: "FINANCE",
            vendor_name: "EXAMPLE CONTRACTOR",
          },
        ]);
      }
      if (where.includes("contract_number != 'DV'")) {
        return ok([{ rows: dollars("nonDvRows", "1"), dollars: dollars("nonDvDollars", "31047.6") }]);
      }
      if (where.includes("contract_number='DV'")) {
        return ok([{ rows: dollars("dvRows", "237"), dollars: dollars("dvDollars", "42964352.09") }]);
      }
      if (where.includes(":created_at")) {
        return ok([{ rows: dollars("createdRows", "238"), dollars: dollars("createdDollars", "42995399.69") }]);
      }
      if (where.includes(":updated_at")) {
        return ok([{
          rows: dollars("updatedRows", "238"),
          dollars: dollars("updatedDollars", "42995399.69"),
          max_updated_at: dollars("maxUpdatedAt", "2026-12-21T09:31:36.595Z"),
        }]);
      }
      return ok([{ rows: dollars("portalRows", "498368"), dollars: dollars("portalDollars", "122459220873.69") }]);
    }
    if (url.includes("/cron/")) {
      cronCalls.push({ url, body: init?.body, method: init?.method ?? "GET" });
      if (opts.sentryFail) throw new Error("sentry unreachable");
      return ok({}, 202);
    }
    if (url.includes("/envelope/")) {
      calls.push({ url, body: init?.body });
      if (opts.sentryFail) throw new Error("sentry unreachable");
      return ok({}, 200);
    }
    throw new Error("unexpected fetch: " + url);
  });
  vi.stubGlobal("fetch", fn);
  return { fn, sentryCalls: calls, cronCalls, publicationCalls };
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
    expect(r.contracts).toMatchObject({ rows: 189643, updatedAt: 1_760_000_000_000 });
    expect(r.payments).toMatchObject({ rows: 498131, updatedAt: 1_760_000_100_000 });
    // The mock view carries no documentation fields; extraction degrades to empties.
    expect(r.payments.metadata).toEqual({
      description: "",
      category: "",
      attribution: "",
      tagsJson: "[]",
      customFieldsJson: "{}",
      columnsJson: "[]",
    });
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

  it("accepts only lowercase hyphenated cron monitor slugs", () => {
    expect(parseCronSlug("janus-chicago-portal-watch")).toBe("janus-chicago-portal-watch");
    expect(parseCronSlug("a")).toBe("a");
    expect(parseCronSlug("Janus-Watch")).toBeNull();
    expect(parseCronSlug("janus watch")).toBeNull();
    expect(parseCronSlug("janus_watch")).toBeNull();
    expect(parseCronSlug("-janus")).toBeNull();
    expect(parseCronSlug("janus-")).toBeNull();
    expect(parseCronSlug("a".repeat(50))).toBe("a".repeat(50));
    expect(parseCronSlug("a".repeat(51))).toBeNull(); // Sentry truncates slugs at 50 chars
    expect(parseCronSlug(undefined)).toBeNull();
  });
});

describe("convex watcher", () => {
  beforeEach(() => {
    delete process.env.SENTRY_DSN;
    delete process.env.SENTRY_CRON_SLUG;
    delete process.env.SENTRY_ENVIRONMENT;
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
    expect(await t.query(api.watch.status)).toEqual({ check: null, history: [], publications: [], metadataChanges: [] });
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

  it("backfills the post-snapshot publication diff once, with compact provenance", async () => {
    const t = convexTest(schema, modules);
    const portal = mockPortal({
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498368", updatedAt: 1_797_845_496 },
    });
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);

    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("ok");
    expect(s.publications).toHaveLength(1);
    const batch = s.publications[0];
    expect(batch).toMatchObject({
      dataset: "payments",
      rows: 238,
      dollars: 42995399.69,
      newRows: 238,
      newDollars: 42995399.69,
      dvRows: 237,
      dvDollars: 42964352.09,
      nonDvRows: 1,
      nonDvDollars: 31047.6,
      portalRowsBefore: 498131,
      portalRowsAfter: 498368,
      portalDollarsBefore: 122416256521.6,
      portalDollarsAfter: 122459220873.69,
      untilUpdatedAt: 1_797_845_496_000,
      maxRowUpdatedAt: Date.parse("2026-12-21T09:31:36.595Z"),
      rowIdsTruncated: true,
    });
    expect(batch.sampleRows).toHaveLength(2);
    expect(batch.sampleRows[0]).toMatchObject({ rowId: "row-one", amount: 3900, contractNumber: "DV" });
    expect(batch.nonDvSampleRows).toHaveLength(1);
    expect(batch.nonDvSampleRows?.[0]).toMatchObject({
      rowId: "row-two",
      amount: 31047.6,
      contractNumber: "12345",
      vendor: "EXAMPLE CONTRACTOR",
    });
    expect(batch.rowIds).toEqual(["row-one", "row-two"]);

    // An unchanged later check must not re-ingest the same batch: the cursor
    // uses the millisecond row timestamp, not just whole-second dataset metadata.
    const diffCalls = portal.publicationCalls.length;
    expect(diffCalls).toBeGreaterThan(0);
    pastCooldown();
    const second = mockPortal({
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498368", updatedAt: 1_797_845_496 },
    });
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect(second.publicationCalls).toHaveLength(0);
    expect((await t.query(api.watch.status)).publications).toHaveLength(1);
  });

  it("backfills non-DV evidence into a legacy batch inside its original row window", async () => {
    const t = convexTest(schema, modules);
    const portal = mockPortal({
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498368", updatedAt: 1_797_845_496 },
    });
    await t.mutation(internal.watch.tick);
    await runOnce(t);

    const current = (await t.query(api.watch.status)).publications[0];
    const legacy: any = { ...current, untilUpdatedAt: current.untilUpdatedAt + 1000 };
    delete legacy.nonDvRows;
    delete legacy.nonDvDollars;
    delete legacy.nonDvSampleRows;
    await t.run(async (ctx) => {
      await ctx.db.insert("publicationBatches", legacy);
    });

    const beforeCalls = portal.publicationCalls.length;
    expect(await t.action(internal.watch.enrichPublicationBatch, {
      untilUpdatedAt: legacy.untilUpdatedAt,
    })).toBe("enriched");
    const addedCalls = portal.publicationCalls.slice(beforeCalls).map((url) => new URL(url));
    expect(addedCalls).toHaveLength(2);
    for (const url of addedCalls) {
      expect(url.searchParams.get("$where")).toContain(":updated_at <=");
    }

    const stored = await t.query(internal.watch.publicationBatchAt, {
      untilUpdatedAt: legacy.untilUpdatedAt,
    });
    expect(stored).toMatchObject({
      nonDvRows: 1,
      nonDvDollars: 31047.6,
    });
    expect(stored?.nonDvSampleRows?.[0]).toMatchObject({
      rowId: "row-two",
      contractNumber: "12345",
      vendor: "EXAMPLE CONTRACTOR",
    });
    expect(await t.action(internal.watch.enrichPublicationBatch, {
      untilUpdatedAt: legacy.untilUpdatedAt,
    })).toBe("current");
    expect(await t.action(internal.watch.enrichPublicationBatch, {
      untilUpdatedAt: 123,
    })).toBe("missing");
  });

  it("advances the publication cursor across a later republication", async () => {
    const t = convexTest(schema, modules);
    mockPortal({
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498368", updatedAt: 1_797_845_496 },
    });
    await t.mutation(internal.watch.tick);
    await runOnce(t);

    pastCooldown();
    mockPortal({
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498370", updatedAt: 1_797_900_000 },
      publication: {
        updatedRows: "5",
        updatedDollars: "1000.25",
        createdRows: "3",
        createdDollars: "700.25",
        dvRows: "4",
        dvDollars: "900.25",
        portalRows: "498370",
        portalDollars: "122459221873.94",
        maxUpdatedAt: "2026-12-22T10:00:00.100Z",
        rows: [
          {
            ":id": "row-later",
            ":created_at": "2026-12-22T10:00:00.100Z",
            ":updated_at": "2026-12-22T10:00:00.100Z",
            voucher_number: "PV3",
            amount: "100.25",
            check_date: "12/20/2026",
            contract_number: "DV",
            vendor_name: "LATER VENDOR",
          },
        ],
      },
    });
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);

    const s = await t.query(api.watch.status);
    expect(s.publications).toHaveLength(2);
    const latest = s.publications[0];
    expect(latest).toMatchObject({
      rows: 5,
      dollars: 1000.25,
      newRows: 3,
      newDollars: 700.25,
      dvRows: 4,
      dvDollars: 900.25,
      portalRowsBefore: 498368,
      portalRowsAfter: 498370,
      portalDollarsBefore: 122459220873.69,
      portalDollarsAfter: 122459221873.94,
      sinceUpdatedAt: Date.parse("2026-12-21T09:31:36.595Z"),
      untilUpdatedAt: 1_797_900_000_000,
      maxRowUpdatedAt: Date.parse("2026-12-22T10:00:00.100Z"),
    });
    // Gross row appearances (5) and net row movement (+2) are deliberately
    // separate: the difference is how replacements/removals become visible.
    expect(latest.portalRowsAfter - latest.portalRowsBefore).toBe(2);
  });

  it("stores a zero-row batch for a deletion-only republication", async () => {
    const t = convexTest(schema, modules);
    mockPortal({
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498100", updatedAt: 1_797_845_496 },
      publication: {
        updatedRows: "0",
        updatedDollars: null,
        createdRows: "0",
        createdDollars: null,
        dvRows: "0",
        dvDollars: null,
        nonDvRows: "0",
        nonDvDollars: null,
        nonDvSampleRows: [],
        portalRows: "498100",
        portalDollars: "122416000000",
        maxUpdatedAt: null,
        rows: [],
      },
    });
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("ok");
    expect(s.publications).toHaveLength(1);
    expect(s.publications[0]).toMatchObject({
      rows: 0,
      dollars: 0,
      newRows: 0,
      dvRows: 0,
      maxRowUpdatedAt: null,
      portalRowsBefore: 498131,
      portalRowsAfter: 498100,
      sampleRows: [],
      rowIds: [],
      rowIdsTruncated: false,
    });
  });

  it("fails without advancing the watermark when the publication diff cannot be read", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    const t = convexTest(schema, modules);
    const reading = {
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498368", updatedAt: 1_797_845_496 },
    };
    const failing = mockPortal({ ...reading, publication: { fail: true } });
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    let s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("failed");
    expect(s.history).toHaveLength(0);
    expect(s.publications).toHaveLength(0);
    expect(failing.sentryCalls).toHaveLength(1);
    expect(failing.sentryCalls[0].body).toContain("diff-read");

    pastCooldown();
    mockPortal(reading);
    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("ok");
    expect(s.publications).toHaveLength(1);
    expect(s.publications[0].rows).toBe(238);
  });

  it("classifies publication invariants and mid-read inconsistency separately for Sentry", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    const reading = {
      contracts: { rows: "189643", updatedAt: 1_797_844_647 },
      payments: { rows: "498368", updatedAt: 1_797_845_496 },
    };
    const expectKind = async (publication: PublicationMock, kind: string) => {
      const t = convexTest(schema, modules);
      const portal = mockPortal({ ...reading, publication });
      await t.mutation(internal.watch.tick);
      await runOnce(t);
      expect((await t.query(api.watch.status)).check?.state).toBe("failed");
      expect(portal.sentryCalls).toHaveLength(1);
      expect(portal.sentryCalls[0].body).toContain(kind);
    };
    await expectKind({ updatedRows: "not-a-count" }, "diff-invariant");
    await expectKind({ portalRows: "498369" }, "diff-inconsistent");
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
    expect(call.body).toContain("metadata-read");
    expect(call.body).toContain("janus-source-watch");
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

  it("reports a cron execution to Sentry Crons with declarative monitor config", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    process.env.SENTRY_CRON_SLUG = "janus-chicago-portal-watch";
    process.env.SENTRY_ENVIRONMENT = "dev";
    const t = convexTest(schema, modules);
    const portal = mockPortal(base);

    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);

    expect((await t.query(api.watch.status)).check?.state).toBe("ok");
    expect(portal.sentryCalls).toHaveLength(0); // ordinary success stays event-quiet
    expect(portal.cronCalls).toHaveLength(2);
    expect(portal.cronCalls.every((call) => call.method === "POST")).toBe(true);
    expect(portal.cronCalls[0].url).toContain(
      "o42.ingest.us.sentry.io/api/987/cron/janus-chicago-portal-watch/0123456789abcdef0123456789abcdef/",
    );
    const [start, finish] = portal.cronCalls.map((call) => JSON.parse(call.body ?? "{}"));
    expect(start).toMatchObject({
      status: "in_progress",
      environment: "dev",
      monitor_config: {
        schedule: { type: "interval", value: 6, unit: "hour" },
        checkin_margin: 30,
        max_runtime: 10,
        failure_issue_threshold: 1,
        recovery_threshold: 1,
      },
    });
    expect(finish).toMatchObject({ status: "ok", environment: "dev" });
    // Terminal check-ins carry the same upsert config: if they are processed
    // before the initial in-progress upsert becomes visible, they can still
    // create/configure the monitor rather than leaving the execution open.
    expect(finish.monitor_config).toEqual(start.monitor_config);
    expect(start.check_in_id).toMatch(/^[0-9a-f]{32}$/);
    expect(finish.check_in_id).toBe(start.check_in_id);
    expect(typeof finish.duration).toBe("number");
  });

  it("closes the cron monitor as an error when the portal read fails", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    process.env.SENTRY_CRON_SLUG = "janus-chicago-portal-watch";
    const t = convexTest(schema, modules);
    const portal = mockPortal({ contracts: { fail: true }, payments: { fail: true } });

    await t.mutation(internal.watch.tick);
    await runOnce(t);

    expect((await t.query(api.watch.status)).check?.state).toBe("failed");
    const statuses = portal.cronCalls.map((call) => JSON.parse(call.body ?? "{}").status);
    expect(statuses).toEqual(["in_progress", "error"]);
    expect(portal.sentryCalls).toHaveLength(1);
    expect(portal.sentryCalls[0].body).toContain("metadata-read");
  });

  it("does not count visitor-requested checks as cron executions", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    process.env.SENTRY_CRON_SLUG = "janus-chicago-portal-watch";
    const t = convexTest(schema, modules);
    const portal = mockPortal(base);

    expect(await t.mutation(api.watch.requestCheck)).toBe(true);
    await runOnce(t);

    expect((await t.query(api.watch.status)).check?.state).toBe("ok");
    expect(portal.cronCalls).toHaveLength(0);
  });

  it("closes a throttled cron invocation as a short successful execution", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    process.env.SENTRY_CRON_SLUG = "janus-chicago-portal-watch";
    const t = convexTest(schema, modules);
    const portal = mockPortal(base);

    expect(await t.mutation(internal.watch.tick)).toBe(true);
    await runOnce(t);
    expect(portal.cronCalls).toHaveLength(2);

    // Still inside the five-minute shared cooldown: the cron fired, but did not
    // need to re-read the portal. It still reports that the scheduler is alive.
    expect(await t.mutation(internal.watch.tick)).toBe(false);
    await runOnce(t);

    expect(portal.cronCalls).toHaveLength(4);
    const bodies = portal.cronCalls.map((call) => JSON.parse(call.body ?? "{}"));
    expect(bodies.map((body) => body.status)).toEqual([
      "in_progress",
      "ok",
      "in_progress",
      "ok",
    ]);
    expect(bodies[1].check_in_id).toBe(bodies[0].check_in_id);
    expect(bodies[3].check_in_id).toBe(bodies[2].check_in_id);
    expect(bodies[2].check_in_id).not.toBe(bodies[0].check_in_id);
    expect(bodies[3].duration).toBe(0);
  });

  it("sends no cron check-ins when the monitor slug is unset or malformed", async () => {
    process.env.SENTRY_DSN = VALID_DSN;
    const t = convexTest(schema, modules);
    const unset = mockPortal(base);
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect(unset.cronCalls).toHaveLength(0);

    process.env.SENTRY_CRON_SLUG = "Bad Slug";
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      pastCooldown();
      const malformed = mockPortal(base);
      expect(await t.mutation(internal.watch.tick)).toBe(true);
      await runOnce(t);
      expect(malformed.cronCalls).toHaveLength(0);
      expect((await t.query(api.watch.status)).check?.state).toBe("ok");
      expect(spy.mock.calls.some(([message]) => String(message).includes("SENTRY_CRON_SLUG"))).toBe(true);
    } finally {
      spy.mockRestore();
    }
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
      publication: null,
    });
    const s = await t.query(api.watch.status);
    expect(s.check?.state).toBe("ok");
    expect(s.history).toHaveLength(1);
    expect(s.history[0].contracts.rows).toBe(189643);
  });

  it("records documentation baselines once, then only exact before/after diffs", async () => {
    const t = convexTest(schema, modules);
    const documented = {
      contracts: { rows: "189643", updatedAt: 1_760_000_000, view: { description: "contracts v1", category: "City Administration" } },
      payments: { rows: "498131", updatedAt: 1_760_000_100, view: { description: "payments v1", tags: ["payments", "finance"] } },
    };
    mockPortal(documented);
    await t.mutation(internal.watch.tick);
    await runOnce(t);

    let s = await t.query(api.watch.status);
    expect(s.metadataChanges).toHaveLength(2);
    for (const c of s.metadataChanges) {
      expect(c.baseline).toBe(true);
      expect(c.diffs).toEqual([]);
    }
    expect(s.metadataChanges.map((c) => c.dataset).sort()).toEqual(["contracts", "payments"]);

    // Identical documentation stores nothing — the watch is evidence of change.
    pastCooldown();
    mockPortal(documented);
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect((await t.query(api.watch.status)).metadataChanges).toHaveLength(2);

    // A methodology-text edit lands as an exact before/after diff on payments only.
    pastCooldown();
    mockPortal({
      ...documented,
      payments: { rows: "498131", updatedAt: 1_760_000_100, view: { description: "payments v2", tags: ["payments", "finance"] } },
    });
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    s = await t.query(api.watch.status);
    expect(s.metadataChanges).toHaveLength(3);
    const change = s.metadataChanges[0];
    expect(change.dataset).toBe("payments");
    expect(change.baseline).toBe(false);
    expect(change.diffs).toEqual([{ field: "description", before: "payments v1", after: "payments v2" }]);
    // contracts is untouched.
    expect(s.metadataChanges.filter((c) => c.dataset === "contracts")).toHaveLength(1);
  });

  it("diffs column definitions and custom fields independently of the description", async () => {
    const t = convexTest(schema, modules);
    const columnsV1 = [
      { fieldName: "amount", name: "Amount", dataTypeName: "number", description: "the payment" },
      { fieldName: ":id", name: "system", dataTypeName: "meta" },
    ];
    const viewV1 = { description: "same", columns: columnsV1, metadata: { custom_fields: { Metadata: { Frequency: "daily" } } } };
    mockPortal({
      contracts: { rows: "189643", updatedAt: 1_760_000_000 },
      payments: { rows: "498131", updatedAt: 1_760_000_100, view: viewV1 },
    });
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    expect((await t.query(api.watch.status)).metadataChanges).toHaveLength(2);

    pastCooldown();
    // System columns are excluded; changing one must not register. But a real
    // column description edit and a custom-field edit each diff separately.
    const columnsV2 = [
      { fieldName: "amount", name: "Amount", dataTypeName: "number", description: "the disbursement" },
      { fieldName: ":id", name: "system-renamed", dataTypeName: "meta" },
    ];
    mockPortal({
      contracts: { rows: "189643", updatedAt: 1_760_000_000 },
      payments: {
        rows: "498131",
        updatedAt: 1_760_000_100,
        view: { ...viewV1, columns: columnsV2, metadata: { custom_fields: { Metadata: { Frequency: "weekly" } } } },
      },
    });
    await t.mutation(internal.watch.tick);
    await runOnce(t);
    const s = await t.query(api.watch.status);
    expect(s.metadataChanges).toHaveLength(3);
    const change = s.metadataChanges.find((c) => !c.baseline);
    expect(change?.dataset).toBe("payments");
    const fields = change?.diffs.map((d) => d.field).sort();
    expect(fields).toEqual(["columnsJson", "customFieldsJson"]);
    const colDiff = change?.diffs.find((d) => d.field === "columnsJson");
    expect(colDiff?.before).toContain("the payment");
    expect(colDiff?.after).toContain("the disbursement");
    expect(colDiff?.before).not.toContain("system");
    const cfDiff = change?.diffs.find((d) => d.field === "customFieldsJson");
    expect(cfDiff?.before).toContain("daily");
    expect(cfDiff?.after).toContain("weekly");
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
  const publication = {
    observedAt: 1_797_850_000_000,
    dataset: "payments",
    sinceUpdatedAt: 1_797_818_652_000,
    untilUpdatedAt: 1_797_845_496_000,
    maxRowUpdatedAt: 1_797_845_496_595,
    rows: 238,
    dollars: 42995399.69,
    newRows: 238,
    newDollars: 42995399.69,
    dvRows: 237,
    dvDollars: 42964352.09,
    nonDvRows: 1,
    nonDvDollars: 31047.6,
    nonDvSampleRows: [{
      rowId: "row-two", createdAt: 1_797_845_496_595, updatedAt: 1_797_845_496_595,
      amount: 31047.6, voucherNumber: "PV2", checkDate: "12/15/2026",
      department: "FINANCE", contractNumber: "12345", vendor: "EXAMPLE CONTRACTOR",
    }],
    portalRowsBefore: 498131,
    portalRowsAfter: 498368,
    portalDollarsBefore: 122416256521.6,
    portalDollarsAfter: 122459220873.69,
    sampleRows: [{
      rowId: "row-one", createdAt: 1_797_845_496_595, updatedAt: 1_797_845_496_595,
      amount: 3900, voucherNumber: "PV1", checkDate: "12/15/2026",
      contractNumber: "DV", vendor: "RICHARDS, KEVIN W",
    }],
    rowIds: ["row-one"],
    rowIdsTruncated: true,
  };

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
      "publication-diff", "pubdiff-list", "judge-live-proof",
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
      if (url === "data/publication-replacements.json") {
        return ok({
          rows: {
            "row-two": {
              replacementCandidate: true,
              snapshotVoucherRows: 1,
              snapshotExactTupleRows: 1,
              snapshotLine: 496238,
              liveVoucherRows: 1,
            },
          },
        });
      }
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
      publications: [publication],
    });
    expect(els["watch-shared-state"].textContent).toContain("failed");
    expect(els["watch-shared-state"].textContent).toContain("previous good reading");
    expect(els["watch-last-good"].textContent).toContain("First observed");
    const items = els["watch-history-list"].innerHTML;
    expect(items.indexOf("190,000")).toBeLessThan(items.indexOf("189,643"));
    expect(items).toContain("source"); // per-source update timestamps visible
    expect(els["watch-src-contracts"].querySelector(".watch-now").textContent).toContain("recorded");
    expect(els["watch-src-contracts"].querySelector(".watch-now").textContent).not.toContain("rows now");
    const pubHtml = els["pubdiff-list"].innerHTML;
    expect(pubHtml).toContain("238 payment rows created or revised");
    expect(pubHtml).toContain("Net ledger movement");
    expect(pubHtml).toContain("+$42,964,352.09");
    expect(pubHtml).toContain("Accounting bridge:");
    expect(pubHtml).toContain("+1 row / +$31,047.60");
    expect(pubHtml).toContain("exactly one removed row");
    expect(pubHtml).toContain("does not expose a deletion event or the old row ID");
    expect(pubHtml).toContain("Visible non-DV row:");
    expect(pubHtml).toContain("EXAMPLE CONTRACTOR");
    expect(pubHtml).toContain("replacement candidate");
    expect(pubHtml).toContain("snapshot line 496,238");
    expect(pubHtml).toContain("not a proven deletion pairing");
    expect(pubHtml).toContain("Query the 1 non-DV row at the source");
    expect(pubHtml).toContain("contract_number+%21%3D");
    expect(pubHtml).toContain("row-one");
    expect(pubHtml).toContain("RICHARDS, KEVIN W");
    expect(els["judge-live-proof"].innerHTML).toContain("Latest:");
    expect(els["judge-live-proof"].innerHTML).toContain("+237 rows/+$42.96M");
    expect(els["judge-live-proof"].innerHTML).toContain("same-voucher replacement candidate");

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
