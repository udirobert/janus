/**
 * Janus source watch — compares a live read of the two Chicago datasets
 * against the snapshot this ledger was built from, and optionally subscribes
 * to a shared check feed over Convex when `janus-convex-url` is configured.
 *
 * No request leaves this origin until the reader presses "Check now" (or, when
 * Convex is configured, the shared feed connects — it only reads the shared
 * status; it still never probes the city on its own).
 */
import { datasets, readPortal } from "./portal.js";

const CONVEX_BUNDLE = "https://cdn.jsdelivr.net/npm/convex@1.52.0/dist/browser.bundle.js";
const CONVEX_BUNDLE_INTEGRITY = "sha384-iByzafxfKX+f354s/rkxnJ6jufud6PmlO/0W0S66fQGke5NqUTgWo5aKokJGoQmr";
const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Compare one live reading with the built snapshot for a single source.
 * @param {{rows:number,updatedAt:number}} reading live portal reading
 * @param {number} snapshotRows rows recorded in stats.json for this source
 * @param {number} builtAtMs Date.parse(meta.retrieved_at) — the snapshot build time
 */
export function compareSource(reading, snapshotRows, builtAtMs) {
  const delta = reading.rows - snapshotRows;
  const newer = reading.updatedAt > builtAtMs;
  return {
    delta,
    newer,
    countLabel: delta === 0
      ? "Same row count"
      : `${delta > 0 ? "+" : "−"}${Math.abs(delta).toLocaleString()} rows vs snapshot`,
    updatedLabel: newer ? "Portal updated after build" : "No later update reported",
  };
}

/**
 * Compare a {contracts,payments} reading against stats meta.
 * @returns {Record<keyof typeof datasets, ReturnType<typeof compareSource>>}
 */
export function compareReading(reading, meta) {
  const builtAtMs = Date.parse(meta.retrieved_at);
  const out = /** @type {any} */ ({});
  for (const name of Object.keys(datasets)) {
    out[name] = compareSource(reading[name], meta.sources[name].rows, builtAtMs);
  }
  return out;
}

const fmtTime = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const roundMoney = (n) => Math.round(n * 100) / 100;
const fmtMoneyCompact = (n) => {
  const abs = Math.abs(n);
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
};
const fmtMoneyExact = (n) => {
  const sign = n < 0 ? "−" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const fmtSignedInt = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toLocaleString()}`;
const fmtSignedMoney = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function renderPublicationBatch(b) {
  const netRows = b.portalRowsAfter - b.portalRowsBefore;
  const netDollars = roundMoney(b.portalDollarsAfter - b.portalDollarsBefore);
  const revisedRows = Math.max(0, b.rows - b.newRows);
  const dvShare = b.rows > 0 ? (100 * b.dvRows / b.rows).toFixed(1) : "0.0";
  const mismatch = netRows !== b.newRows || Math.abs(netDollars - b.newDollars) > 0.005;
  const samples = b.sampleRows.map((r) => `<tr>
    <td>${esc(r.vendor || "—")}</td>
    <td class="num">${r.amount == null ? "—" : esc(fmtMoneyExact(r.amount))}</td>
    <td>${r.contractNumber === "DV" ? "<strong>DV</strong>" : esc(r.contractNumber || "—")}</td>
    <td>${esc(r.checkDate || "—")}</td>
    <td>${esc(r.department || "—")}</td>
    <td><code>${esc(r.rowId)}</code></td>
  </tr>`).join("");
  return `<article class="pubbatch">
    <header>
      <strong>${b.rows.toLocaleString()} payment row${b.rows === 1 ? "" : "s"} created or revised</strong>
      <span>portal update ${esc(fmtTime(b.untilUpdatedAt))} · observed ${esc(fmtTime(b.observedAt))}</span>
    </header>
    <p class="pubbatch-main">${esc(fmtMoneyCompact(b.dollars))} across the created/revised rows; ${b.dvRows.toLocaleString()} (${dvShare}%) are marked <code>DV</code>, totaling ${esc(fmtMoneyCompact(b.dvDollars))}.</p>
    <p class="pubbatch-net">Net ledger movement: <strong>${fmtSignedInt(netRows)} rows</strong> and <strong>${esc(fmtSignedMoney(netDollars))}</strong>. ${b.newRows.toLocaleString()} rows are new; ${revisedRows.toLocaleString()} are revisions to existing rows.</p>
    ${mismatch ? `<p class="pubbatch-trace">Gross publication activity and net movement differ. The portal does not expose deleted or replaced rows individually, so that gap is itself the visible trace — not an inference about intent.</p>` : ""}
    <details class="pubbatch-details">
      <summary>Sample rows and source-row provenance</summary>
      ${samples ? `<div class="pubtable-wrap"><table class="mini pubtable"><thead><tr><th>Vendor</th><th class="num">Amount</th><th>Contract</th><th>Date</th><th>Department</th><th>Source row</th></tr></thead><tbody>${samples}</tbody></table></div>` : `<p class="explain">No row samples were visible in this interval.</p>`}
      <p class="srcnote">${b.rowIds.length.toLocaleString()} source row ID${b.rowIds.length === 1 ? "" : "s"} recorded${b.rowIdsTruncated ? " (truncated for a large batch)" : ""}. Watermark: rows whose <code>:updated_at</code> is after ${esc(fmtTime(b.sinceUpdatedAt))}.</p>
      ${b.rowIds.length ? `<p class="rowids">${b.rowIds.map((id) => `<code>${esc(id)}</code>`).join(" ")}</p>` : ""}
    </details>
  </article>`;
}

function renderPublications(publications, unavailable = false) {
  const root = document.getElementById("publication-diff");
  const list = document.getElementById("pubdiff-list");
  if (!root || !list) return;
  root.classList.remove("hidden");
  if (unavailable) {
    list.innerHTML = `<p class="explain">Publication diffs require the shared watcher; it is unavailable right now. The frozen ledger below is unaffected.</p>`;
  } else if (!publications.length) {
    list.innerHTML = `<p class="explain">No post-snapshot publication diff has been recorded yet. When the city republishes, the delta appears here without a rebuild.</p>`;
  } else {
    list.innerHTML = publications.map(renderPublicationBatch).join("");
  }
}

/* ---------- DOM wiring (browser only) ---------- */

if (typeof document !== "undefined" && document.getElementById("source-watch")) {
  initWatch();
}

async function initWatch() {
  const $ = (id) => document.getElementById(id);
  const btn = $("watch-check");
  const statusEl = $("watch-status");
  const say = (msg) => { statusEl.textContent = msg; };

  btn.disabled = true;

  let meta = null;
  try {
    meta = (await (await fetch("data/stats.json")).json()).meta;
  } catch {
    say("Could not load the snapshot metadata — checks are unavailable on this build.");
    return; // button stays disabled; nothing else to wire
  }
  const builtAt = fmtTime(Date.parse(meta.retrieved_at));
  for (const name of Object.keys(datasets)) {
    const card = $(`watch-src-${name}`);
    card.querySelector(".watch-baseline").textContent =
      `${meta.sources[name].rows.toLocaleString()} rows in snapshot`;
    card.querySelector("a").href = `https://data.cityofchicago.org/d/${datasets[name]}`;
  }
  $("watch-built").textContent = `Ledger snapshot built ${builtAt}.`;

  /** Paint a reading. `recorded` readings come from shared history and may be stale. */
  const paintResult = (reading, recorded = false) => {
    const cmp = compareReading(reading, meta);
    for (const name of Object.keys(datasets)) {
      const card = $(`watch-src-${name}`);
      const c = cmp[name];
      card.querySelector(".watch-now").textContent = recorded
        ? `${reading[name].rows.toLocaleString()} rows recorded — ${c.countLabel}. ${c.updatedLabel} (source updated ${fmtTime(reading[name].updatedAt)}).`
        : `${reading[name].rows.toLocaleString()} rows now — ${c.countLabel}. ${c.updatedLabel} (source updated ${fmtTime(reading[name].updatedAt)}).`;
      card.classList.toggle("watch-changed", c.delta !== 0 || c.newer);
    }
  };

  /** Reject after CONNECT_TIMEOUT_MS so a hung call can't stall the UI. */
  async function bounded(p) {
    let timer;
    try {
      return await Promise.race([
        p,
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Timed out")), CONNECT_TIMEOUT_MS); }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /* --- optional Convex shared feed --- */
  const convexUrl = document.querySelector('meta[name="janus-convex-url"]')?.content?.trim();
  const sharedEl = $("watch-shared");
  const sharedState = $("watch-shared-state");
  let client = null;

  async function localCheck() {
    say("Checking the city portal…");
    try {
      const reading = await readPortal();
      paintResult(reading);
      const changed = Object.values(compareReading(reading, meta)).some((c) => c.delta !== 0);
      say(changed
        ? `Checked ${fmtTime(Date.now())} — the portal now holds different row counts than this snapshot.`
        : `Checked ${fmtTime(Date.now())} — row counts still match this snapshot.`);
    } catch {
      say("Check failed — the portal could not be read. Any earlier reading above is kept, not overwritten.");
    }
  }

  /** Drop the shared client: stop it, ignore late callbacks, fall back to direct checks. */
  function dropClient(reason) {
    if (!client) return;
    const dead = client;
    client = null;
    try { dead.close(); } catch { /* already gone */ }
    sharedState.textContent = `Shared feed disconnected (${reason}). The Check button now runs a direct one-off check.`;
  }

  function renderShared(status) {
    if (!client) return; // late callback after disconnect — ignore
    const { check, history, publications } = status || { check: null, history: [], publications: [] };
    renderPublications(publications || []);
    if (check?.state === "checking") {
      sharedState.textContent = `A shared check is running (started ${fmtTime(check.startedAt)}).`;
    } else if (check?.state === "failed") {
      sharedState.textContent = `Last shared check failed ${fmtTime(check.finishedAt)}` +
        (history.length ? " — showing the previous good reading below." : ".");
    } else if (check?.finishedAt) {
      sharedState.textContent = `Last shared check ${fmtTime(check.finishedAt)}.`;
    } else {
      sharedState.textContent = "Shared feed connected — no check has run yet.";
    }
    if (history.length) {
      const latest = history[0];
      paintResult(latest, true);
      $("watch-last-good").textContent =
        `First observed ${fmtTime(latest.checkedAt)} — contracts ${latest.contracts.rows.toLocaleString()} rows, payments ${latest.payments.rows.toLocaleString()} rows.`;
      $("watch-history-list").innerHTML = history.map((h) =>
        `<li>${esc(fmtTime(h.checkedAt))} — contracts ${h.contracts.rows.toLocaleString()} (source ${esc(fmtTime(h.contracts.updatedAt))}) · payments ${h.payments.rows.toLocaleString()} (source ${esc(fmtTime(h.payments.updatedAt))})</li>`,
      ).join("");
      $("watch-history").classList.remove("hidden");
    }
  }

  if (convexUrl) {
    sharedEl.classList.remove("hidden");
    sharedState.textContent = "Connecting to shared check feed…";
    try {
      await bounded(new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = CONVEX_BUNDLE;
        s.integrity = CONVEX_BUNDLE_INTEGRITY;
        s.crossOrigin = "anonymous";
        s.onload = resolve;
        s.onerror = () => reject(new Error("Convex client failed to load"));
        document.head.appendChild(s);
      }));
      client = new window.convex.ConvexClient(convexUrl);
    } catch (e) {
      sharedState.textContent =
        `Shared feed unavailable (${e.message}). The Check button runs a direct one-off check.`;
      client = null;
      renderPublications([], true);
    }
  }

  if (client) {
    const subTimer = setTimeout(() => dropClient("subscription timed out"), CONNECT_TIMEOUT_MS);
    client.onUpdate("watch:status", {}, (status) => {
      clearTimeout(subTimer);
      renderShared(status);
    }, () => dropClient("subscription error"));
  }

  /* --- Check now --- */
  let busy = false;
  btn.disabled = false;
  btn.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    try {
      if (client) {
        say("Asking the shared watcher to check the portal…");
        try {
          const started = await bounded(client.mutation("watch:requestCheck", {}));
          say(started
            ? "Shared check accepted. See the shared feed below."
            : "Shared checks are limited to one every 5 minutes for everyone — try again shortly.");
        } catch {
          dropClient("request failed");
          await localCheck();
        }
      } else {
        await localCheck();
      }
    } finally {
      busy = false;
      btn.disabled = false;
    }
  });
}
