/**
 * Janus source watch — shared reader for the two City of Chicago Socrata
 * datasets behind this ledger. Native ESM: imported by docs/watch.js in the
 * browser and by convex/watch.ts in the backend.
 *
 * No other queries on city data: one row-count request plus one dataset
 * metadata request per source, per check.
 */

export const datasets = { contracts: "rsxa-ify5", payments: "s4vu-giwb" };

const SITE = "https://data.cityofchicago.org";
const MAX_UPDATED_AT_S = 8_640_000_000_000; // ~273k years in seconds — sanity bound

/**
 * @param {keyof typeof datasets} name
 * @param {AbortSignal} [signal]
 * @returns {Promise<{rows: number, updatedAt: number}>} updatedAt in epoch ms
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
  return { rows: Number(rows), updatedAt: view.rowsUpdatedAt * 1000 };
}

/**
 * Read both sources once, bounded to 12s total.
 * @returns {Promise<{contracts: {rows:number,updatedAt:number}, payments: {rows:number,updatedAt:number}}>}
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
