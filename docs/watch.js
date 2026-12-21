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
const COOLDOWN_MS = 5 * 60 * 1000;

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
    updatedLabel: newer ? "Portal updated after build" : "No update since build",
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

/** Diff two stored observations; null when nothing changed. */
export function observationsDiffer(a, b) {
  if (!a || !b) return true;
  return ["contracts", "payments"].some(
    (k) => a[k].rows !== b[k].rows || a[k].updatedAt !== b[k].updatedAt,
  );
}

const fmtTime = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------- DOM wiring (browser only) ---------- */

if (typeof document !== "undefined" && document.getElementById("source-watch")) {
  initWatch();
}

async function initWatch() {
  const $ = (id) => document.getElementById(id);
  const btn = $("watch-check");
  const statusEl = $("watch-status");
  const meta = await (await fetch("data/stats.json")).json().then((s) => s.meta);
  const builtAt = fmtTime(Date.parse(meta.retrieved_at));

  for (const name of Object.keys(datasets)) {
    const card = $(`watch-src-${name}`);
    card.querySelector(".watch-baseline").textContent =
      `${meta.sources[name].rows.toLocaleString()} rows at snapshot build ${builtAt}`;
    card.querySelector("a").href = `https://data.cityofchicago.org/d/${datasets[name]}`;
  }
  $("watch-built").textContent = `Ledger snapshot built ${builtAt}.`;

  const say = (msg) => { statusEl.textContent = msg; };

  const paintResult = (reading) => {
    const cmp = compareReading(reading, meta);
    for (const name of Object.keys(datasets)) {
      const card = $(`watch-src-${name}`);
      const c = cmp[name];
      card.querySelector(".watch-now").textContent =
        `${reading[name].rows.toLocaleString()} rows now — ${c.countLabel}. ${c.updatedLabel} (source updated ${fmtTime(reading[name].updatedAt)}).`;
      card.classList.toggle("watch-changed", c.delta !== 0 || c.newer);
    }
  };

  /* --- optional Convex shared feed --- */
  const convexUrl = document.querySelector('meta[name="janus-convex-url"]')?.content?.trim();
  const sharedEl = $("watch-shared");
  let client = null;
  if (convexUrl) {
    sharedEl.classList.remove("hidden");
    $("watch-shared-state").textContent = "Connecting to shared check feed…";
    try {
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = CONVEX_BUNDLE;
        s.integrity = CONVEX_BUNDLE_INTEGRITY;
        s.crossOrigin = "anonymous";
        s.onload = resolve;
        s.onerror = () => reject(new Error("Convex client failed to load"));
        document.head.appendChild(s);
      });
      client = new window.convex.ConvexClient(convexUrl);
    } catch {
      $("watch-shared-state").textContent =
        "Shared feed unavailable — the Check button still runs a direct one-off check.";
      client = null;
    }
  }

  if (client) {
    const timer = setTimeout(() => {
      if (!client) return;
      $("watch-shared-state").textContent =
        "Shared feed not reachable (timed out or offline). Direct checks still work.";
    }, CONNECT_TIMEOUT_MS);

    client.onUpdate("watch:status", {}, (status) => {
      clearTimeout(timer);
      renderShared(status);
    });
  }

  function renderShared(status) {
    const state = $("watch-shared-state");
    const { check, history } = status || { check: null, history: [] };
    if (check?.state === "checking") {
      state.textContent = `A shared check is running (started ${fmtTime(check.startedAt)}).`;
    } else if (check?.state === "failed") {
      state.textContent = `Last shared check failed ${fmtTime(check.finishedAt)} — showing the previous good reading below.`;
    } else if (check?.finishedAt) {
      state.textContent = `Last shared check ${fmtTime(check.finishedAt)}.`;
    } else {
      state.textContent = "Shared feed connected — no check has run yet.";
    }
    if (history.length) {
      const latest = history[0];
      paintResult(latest);
      const changed = history.filter((h, i) => i === history.length - 1 || observationsDiffer(h, history[i + 1]));
      $("watch-last-good").textContent =
        `Latest successful reading ${fmtTime(latest.checkedAt)} — contracts ${latest.contracts.rows.toLocaleString()} rows, payments ${latest.payments.rows.toLocaleString()} rows.` +
        (changed[0] === latest ? "" : ` Last change recorded ${fmtTime(changed[0].checkedAt)}.`);
      $("watch-history-list").innerHTML = [...history].reverse().map((h) =>
        `<li>${esc(fmtTime(h.checkedAt))} — contracts ${h.contracts.rows.toLocaleString()} · payments ${h.payments.rows.toLocaleString()}</li>`,
      ).join("");
      $("watch-history").classList.remove("hidden");
    }
  }

  /* --- Check now --- */
  let busy = false;
  btn.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    if (client) {
      say("Asking the shared watcher to check the portal…");
      try {
        const started = await client.mutation("watch:requestCheck", {});
        say(started
          ? "Shared check started — results will appear here when it finishes."
          : "Shared checks are limited to one every 5 minutes for everyone — try again shortly.");
      } catch {
        say("Could not reach the shared watcher — trying a direct check instead.");
        await localCheck();
      }
    } else {
      await localCheck();
    }
    busy = false;
    btn.disabled = false;
  });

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
}
