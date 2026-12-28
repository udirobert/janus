/**
 * Janus source watch — shared reader for the active market's two Socrata
 * datasets. Chicago is the first ledger; the market object is the narrow
 * expansion seam, not a claim that another market is already supported.
 * Native ESM: imported by docs/watch.js in the browser and by convex/watch.ts
 * in the backend.
 *
 * Ordinary checks stay small: one row-count request plus one dataset metadata
 * request per source. Only when the payments dataset passes the stored
 * publication watermark does the backend make the bounded diff reads below —
 * compact aggregates plus at most 100 provenance rows, never a row mirror.
 */

export const activeMarket = Object.freeze({
  key: "chicago",
  name: "Chicago",
  sourceName: "City of Chicago",
  sourceHost: "https://data.cityofchicago.org",
  datasets: Object.freeze({ contracts: "rsxa-ify5", payments: "s4vu-giwb" }),
});
export const datasets = activeMarket.datasets;

/**
 * The frozen ledger this site publishes. These values mirror docs/data/stats.json;
 * the publication-diff watcher uses them only as the initial watermark before it
 * has stored a batch of its own. They are snapshot constants, not live state.
 */
export const ledgerSnapshot = Object.freeze({
  retrievedAtMs: Date.parse("2026-12-21T02:04:12+00:00"),
  paymentsRows: 498_131,
  paymentsDollars: 122_416_256_521.6,
});

const SITE = activeMarket.sourceHost;
const MAX_UPDATED_AT_S = 8_640_000_000_000; // ~273k years in seconds — sanity bound
const PUBLICATION_ROW_SAMPLE_LIMIT = 100;
const PUBLICATION_DISPLAY_SAMPLE_LIMIT = 6;
const PUBLICATION_NON_DV_SAMPLE_LIMIT = 6;
export const NON_DV_CONTRACT_WHERE = "(contract_number != 'DV' OR contract_number IS NULL)";
export const PUBLICATION_ROW_SELECT = ":id,:created_at,:updated_at,voucher_number,amount,check_date,department_name,contract_number,vendor_name";

/** Key-sorted deterministic JSON, so identical content compares byte-equal. */
function canonicalJson(value) {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (value && typeof value === "object") {
    return "{" + Object.keys(value).sort()
      .map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k]))
      .join(",") + "}";
  }
  const out = JSON.stringify(value);
  return out === undefined ? "null" : out;
}

/**
 * Extract the documentation fields of a Socrata dataset view that matter for
 * interpreting the ledger — description (where the methodology text lives),
 * column definitions, tags and publisher custom fields — as canonical strings
 * suitable for exact before/after diffing. Volatile operational fields such as
 * rowsUpdatedAt are deliberately excluded: they are covered by the row-count
 * watch, not documentation. Missing fields degrade to empty values rather
 * than failing, because absence of documentation is itself the recorded fact.
 */
export function extractViewMetadata(view) {
  const columns = (Array.isArray(view?.columns) ? view.columns : [])
    .filter((c) => c && typeof c.fieldName === "string" && c.fieldName && !c.fieldName.startsWith(":"))
    .map((c) => ({
      fieldName: c.fieldName,
      name: typeof c.name === "string" ? c.name : "",
      dataTypeName: typeof c.dataTypeName === "string" ? c.dataTypeName : "",
      description: typeof c.description === "string" ? c.description : "",
    }))
    .sort((a, b) => (a.fieldName < b.fieldName ? -1 : a.fieldName > b.fieldName ? 1 : 0));
  const tags = (Array.isArray(view?.tags) ? view.tags.filter((t) => typeof t === "string") : []).slice().sort();
  const customFields = view?.metadata?.custom_fields && typeof view.metadata.custom_fields === "object"
    ? view.metadata.custom_fields
    : {};
  return {
    description: typeof view?.description === "string" ? view.description : "",
    category: typeof view?.category === "string" ? view.category : "",
    attribution: typeof view?.attribution === "string" ? view.attribution : "",
    tagsJson: canonicalJson(tags),
    customFieldsJson: canonicalJson(customFields),
    columnsJson: canonicalJson(columns),
  };
}

/**
 * @param {keyof typeof datasets} name
 * @param {AbortSignal} [signal]
 * @returns {Promise<{rows: number, updatedAt: number, metadata: ReturnType<typeof extractViewMetadata>}>} updatedAt in epoch ms
 */
export async function readSource(name, signal) {
  const id = datasets[name];
  if (!id) throw new Error("Unknown source");
  // `cache` is a browser hint; Convex's default runtime does not support it.
  const init = typeof window === "undefined" ? { signal } : { signal, cache: "no-store" };
  const [count, meta] = await Promise.all([
    fetch(`${SITE}/resource/${id}.json?%24select=count%28%2A%29%20as%20rows`, init),
    fetch(`${SITE}/api/views/${id}.json`, init),
  ]);
  if (!count.ok || !meta.ok) throw new Error("Source unavailable");
  const [list, view] = await Promise.all([count.json(), meta.json()]);
  const rows = list?.[0]?.rows;
  if (
    !Array.isArray(list) || list.length !== 1 ||
    typeof rows !== "string" || !/^\d+$/.test(rows) ||
    !Number.isSafeInteger(Number(rows)) ||
    view?.id !== id ||
    !Number.isSafeInteger(view.rowsUpdatedAt) ||
    view.rowsUpdatedAt <= 0 ||
    view.rowsUpdatedAt > MAX_UPDATED_AT_S
  ) {
    throw new Error("Invalid source");
  }
  return { rows: Number(rows), updatedAt: view.rowsUpdatedAt * 1000, metadata: extractViewMetadata(view) };
}

/**
 * Read both sources once, bounded to 12s total.
 * @returns {Promise<{contracts: {rows:number,updatedAt:number,metadata:any}, payments: {rows:number,updatedAt:number,metadata:any}}>}
 */
export async function readPortal() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const [contracts, payments] = await Promise.all([
      readSource("contracts", controller.signal),
      readSource("payments", controller.signal),
    ]);
    return { contracts, payments };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/* ---------- publication-diff reads ---------- */

function socrataUrl(id, params) {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) q.set(key, value);
  return `${SITE}/resource/${id}.json?${q.toString()}`;
}

/**
 * Build a canonical payments-resource URL for provenance links. The browser
 * uses this only as a link target; it does not fetch the city unless a reader
 * opens the link (or presses Check now for the separate live count read).
 */
export function paymentSourceUrl(params) {
  return socrataUrl(datasets.payments, params);
}

/** Exclusive lower/upper row-updated-at window, matching a compact batch. */
export function paymentUpdatedWhere(sinceUpdatedAt, untilRowUpdatedAt = null) {
  let where = `:updated_at > '${isoMs(sinceUpdatedAt)}'`;
  if (untilRowUpdatedAt != null) where += ` AND :updated_at <= '${isoMs(untilRowUpdatedAt)}'`;
  return where;
}

async function readSocrata(id, params, signal) {
  const init = typeof window === "undefined" ? { signal } : { signal, cache: "no-store" };
  const res = await fetch(socrataUrl(id, params), init);
  if (!res.ok) throw new Error("Publication source unavailable");
  return res.json();
}

function validCount(value) {
  return typeof value === "string" && /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
}

function validMoney(value) {
  return typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
}

function roundMoney(n) {
  return Math.round(n * 100) / 100;
}

/** Parse the one-row aggregate shape count(*)+sum(amount) returns. */
function readAggregate(body) {
  if (!Array.isArray(body) || body.length !== 1) throw new Error("Invalid publication aggregate");
  const row = body[0] ?? {};
  if (!validCount(row.rows)) throw new Error("Invalid publication aggregate");
  const rows = Number(row.rows);
  // sum() is null on an empty set; otherwise it must be a decimal string.
  if (rows === 0 && row.dollars == null) return { rows, dollars: 0 };
  if (!validMoney(row.dollars)) throw new Error("Invalid publication aggregate");
  return { rows, dollars: roundMoney(Number(row.dollars)) };
}

function readMaxRowUpdatedAt(body, rows) {
  const raw = body[0]?.max_updated_at;
  if (rows === 0 && raw == null) return null;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) throw new Error("Invalid publication watermark row");
  return ms;
}

function isoMs(ms) {
  return new Date(ms).toISOString();
}

function optionalString(value) {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parsePublicationRows(rowsBody) {
  if (!Array.isArray(rowsBody)) throw new Error("Invalid publication rows");
  return rowsBody.map((raw) => {
    const rowId = raw?.[":id"];
    const createdAt = Date.parse(raw?.[":created_at"]);
    const updatedAt = Date.parse(raw?.[":updated_at"]);
    if (typeof rowId !== "string" || !rowId || !Number.isFinite(createdAt) || !Number.isFinite(updatedAt)) {
      throw new Error("Invalid publication row");
    }
    const out = { rowId, createdAt, updatedAt };
    const amount = raw.amount;
    if (validMoney(amount)) out.amount = roundMoney(Number(amount));
    const fields = {
      voucherNumber: "voucher_number",
      checkDate: "check_date",
      department: "department_name",
      contractNumber: "contract_number",
      vendor: "vendor_name",
    };
    for (const [to, from] of Object.entries(fields)) {
      const value = optionalString(raw[from]);
      if (value !== undefined) out[to] = value;
    }
    return out;
  });
}

async function readNonDvEvidence(id, updatedWhere, signal) {
  const [nonDvBody, nonDvRowsBody] = await Promise.all([
    readSocrata(id, {
      $select: "count(*) as rows,sum(amount) as dollars",
      $where: `${updatedWhere} AND ${NON_DV_CONTRACT_WHERE}`,
    }, signal),
    readSocrata(id, {
      $select: PUBLICATION_ROW_SELECT,
      $where: `${updatedWhere} AND ${NON_DV_CONTRACT_WHERE}`,
      $order: ":updated_at ASC",
      $limit: String(PUBLICATION_NON_DV_SAMPLE_LIMIT),
    }, signal),
  ]);
  const nonDv = readAggregate(nonDvBody);
  return {
    nonDvRows: nonDv.rows,
    nonDvDollars: nonDv.dollars,
    nonDvSampleRows: parsePublicationRows(nonDvRowsBody),
  };
}

/**
 * Re-read the bounded non-DV evidence for an already stored batch. This is for
 * evidence backfills only: the upper bound is the batch's maximum row timestamp,
 * so later republications cannot leak into the historical window.
 */
export async function readNonDvPublicationEvidence(args) {
  const { sinceUpdatedAt, untilRowUpdatedAt } = args;
  if (!Number.isFinite(sinceUpdatedAt) || sinceUpdatedAt < 0) throw new Error("Invalid publication watermark");
  if (untilRowUpdatedAt == null) {
    return { nonDvRows: 0, nonDvDollars: 0, nonDvSampleRows: [] };
  }
  if (!Number.isFinite(untilRowUpdatedAt) || untilRowUpdatedAt < sinceUpdatedAt) {
    throw new Error("Invalid publication watermark");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await readNonDvEvidence(
      datasets.payments,
      paymentUpdatedWhere(sinceUpdatedAt, untilRowUpdatedAt),
      controller.signal,
    );
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

/**
 * Read a compact summary of payment rows created or revised since a watermark.
 * This intentionally does not mirror the dataset into Convex: bounded aggregate
 * reads plus at most 100 provenance rows and six non-DV evidence rows. The
 * caller supplies the portal row count it just observed; if the whole-dataset
 * aggregate disagrees, the read is treated as inconsistent and retried on a
 * later check rather than writing a batch whose endpoints do not line up.
 *
 * @param {{
 *   sinceUpdatedAt: number,
 *   untilUpdatedAt: number,
 *   portalRowsBefore: number,
 *   portalRowsAfter: number,
 *   portalDollarsBefore: number,
 * }} args timestamps in epoch ms; sinceUpdatedAt is exclusive
 */
export async function readPaymentPublication(args) {
  const { sinceUpdatedAt, untilUpdatedAt, portalRowsBefore, portalRowsAfter, portalDollarsBefore } = args;
  for (const n of [sinceUpdatedAt, untilUpdatedAt, portalRowsBefore, portalRowsAfter, portalDollarsBefore]) {
    if (!Number.isFinite(n) || n < 0) throw new Error("Invalid publication watermark");
  }
  const id = datasets.payments;
  const sinceIso = isoMs(sinceUpdatedAt);
  const updatedWhere = `:updated_at > '${sinceIso}'`;
  const aggregateSelect = "count(*) as rows,sum(amount) as dollars";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const nonDvWhere = `${updatedWhere} AND ${NON_DV_CONTRACT_WHERE}`;
    const [updatedBody, createdBody, dvBody, nonDvBody, rowsBody, nonDvRowsBody, portalTotalBody] = await Promise.all([
      readSocrata(id, {
        $select: `${aggregateSelect},max(:updated_at) as max_updated_at`,
        $where: updatedWhere,
      }, controller.signal),
      readSocrata(id, {
        $select: aggregateSelect,
        $where: `${updatedWhere} AND :created_at > '${sinceIso}'`,
      }, controller.signal),
      readSocrata(id, {
        $select: aggregateSelect,
        $where: `${updatedWhere} AND contract_number='DV'`,
      }, controller.signal),
      readSocrata(id, {
        $select: aggregateSelect,
        $where: nonDvWhere,
      }, controller.signal),
      readSocrata(id, {
        $select: PUBLICATION_ROW_SELECT,
        $where: updatedWhere,
        $order: ":updated_at ASC",
        $limit: String(PUBLICATION_ROW_SAMPLE_LIMIT),
      }, controller.signal),
      readSocrata(id, {
        $select: PUBLICATION_ROW_SELECT,
        $where: nonDvWhere,
        $order: ":updated_at ASC",
        $limit: String(PUBLICATION_NON_DV_SAMPLE_LIMIT),
      }, controller.signal),
      readSocrata(id, { $select: aggregateSelect }, controller.signal),
    ]);

    const updated = readAggregate(updatedBody);
    const maxRowUpdatedAt = readMaxRowUpdatedAt(updatedBody, updated.rows);
    const created = readAggregate(createdBody);
    const dv = readAggregate(dvBody);
    const nonDv = readAggregate(nonDvBody);
    const portalTotal = readAggregate(portalTotalBody);
    if (dv.rows + nonDv.rows !== updated.rows) {
      throw new Error("Invalid publication aggregate");
    }
    if (portalTotal.rows !== portalRowsAfter) {
      throw new Error("Portal changed during publication read");
    }
    const parsedRows = parsePublicationRows(rowsBody);
    const parsedNonDvRows = parsePublicationRows(nonDvRowsBody);

    return {
      dataset: "payments",
      sinceUpdatedAt,
      untilUpdatedAt,
      maxRowUpdatedAt,
      rows: updated.rows,
      dollars: updated.dollars,
      newRows: created.rows,
      newDollars: created.dollars,
      dvRows: dv.rows,
      dvDollars: dv.dollars,
      nonDvRows: nonDv.rows,
      nonDvDollars: nonDv.dollars,
      nonDvSampleRows: parsedNonDvRows,
      portalRowsBefore,
      portalRowsAfter,
      portalDollarsBefore,
      portalDollarsAfter: portalTotal.dollars,
      sampleRows: parsedRows.slice(0, PUBLICATION_DISPLAY_SAMPLE_LIMIT),
      rowIds: parsedRows.map((r) => r.rowId),
      rowIdsTruncated: updated.rows > parsedRows.length,
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
