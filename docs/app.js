/* Janus static frontend — all data precomputed, loaded lazily per view. */
"use strict";

const fmtMoney = (n) => {
  if (n == null) return "—";
  const abs = Math.abs(n);
  if (abs >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (abs >= 1e6) return "$" + (n / 1e6).toFixed(1) + "M";
  if (abs >= 1e3) return "$" + (n / 1e3).toFixed(0) + "K";
  return "$" + n.toFixed(2);
};
const fmtMoneyFull = (n) => n == null ? "—" : "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const fmtMoneyExact = (n) => n == null ? "—" : "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const pct = (x) => x == null ? "—" : (x * 100).toFixed(1) + "%";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const cap = (s) => (s || "").toLowerCase().replace(/(?:^|\s|[\/(-])([a-z])/g, (m) => m.toUpperCase());

let annotationsModule = null;
let recentNotesMounted = false;
async function mountOverviewNotes() {
  if (recentNotesMounted) return;
  const watch = document.getElementById("source-watch");
  if (!watch) return;
  recentNotesMounted = true;
  try {
    if (!annotationsModule) annotationsModule = await import("./annotations.js");
    await annotationsModule.mountRecentNotes(watch);
  } catch { /* optional layer */ }
}

let noteCountsStarted = false;
async function ensureNoteCounts() {
  if (noteCountsStarted) return;
  noteCountsStarted = true;
  try {
    if (!annotationsModule) annotationsModule = await import("./annotations.js");
    await annotationsModule.startNoteCounts(() => {
      // Re-render whenever counts change while the vendors view is visible.
      // renderVendors is idempotent and cache-backed, so calling it early —
      // before the first paint finishes — is safe and closes the race where
      // counts arrive before vendors.json does.
      const v = document.getElementById("view-vendors");
      if (v && !v.classList.contains("hidden")) renderVendors();
    });
  } catch { /* optional layer */ }
}
function noteBadge(key) {
  const n = annotationsModule ? annotationsModule.noteCountFor(key) : 0;
  return n > 0 ? ` <span class="note-badge" title="${n} published reader note${n === 1 ? "" : "s"}">${n} note${n === 1 ? "" : "s"}</span>` : "";
}

async function mountVendorNotes(box, target) {
  try {
    if (!annotationsModule) annotationsModule = await import("./annotations.js");
    await annotationsModule.mountAnnotations(box, target);
  } catch { /* notes are optional — the static record is complete without them */ }
}

const cache = {};
async function load(name) {
  if (!cache[name]) {
    const r = await fetch("data/" + name);
    if (!r.ok) throw new Error("missing " + name);
    cache[name] = await r.json();
  }
  return cache[name];
}

let ADVISORY = {};
fetch("data/advisory.json").then(r => r.ok ? r.json() : {}).then(j => { ADVISORY = j.items || {}; if (location.hash.includes("vendors")) renderVendors(); injectOverviewAdvisory(); }).catch(() => {});

/* ---------- router ---------- */
const views = ["overview", "markets", "uncontracted", "vendors", "departments", "awards", "method"];
let loaded = {};
function route() {
  const parts = (location.hash || "#overview").slice(1).split("/");
  const h = parts[0] || "overview";
  const deepKey = parts.length > 1 ? decodeURIComponent(parts.slice(1).join("/")) : null;
  const v = views.includes(h) ? h : "overview";
  views.forEach(name => {
    document.getElementById("view-" + name).classList.toggle("hidden", name !== v);
  });
  document.querySelectorAll("nav a").forEach(a => a.classList.toggle("active", a.dataset.view === v));
  if (!loaded[v]) {
    loaded[v] = true;
    ({ overview: renderOverview, markets: renderMarkets, uncontracted: renderUncontracted, vendors: renderVendors,
       departments: renderDepartments, awards: renderAwards, method: renderMethod })[v]();
  }
  if (v === "vendors" && deepKey) {
    renderVendors().then(() => openVendor(deepKey));
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
document.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-scroll-target]");
  if (!trigger) return;
  const target = document.getElementById(trigger.dataset.scrollTarget);
  if (target) {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  }
});

function injectOverviewAdvisory() {
  if (!ADVISORY._overall) return;
  if (document.querySelector("#view-overview .advisory")) return;
  const watch = document.querySelector("#source-watch");
  if (!watch) return;
  const div = document.createElement("div");
  div.className = "advisory";
  div.style.margin = "0 0 22px";
  div.innerHTML = `<span class="tag">Advisory — model-generated, not evidence</span><p>${esc(ADVISORY._overall)}</p>`;
  watch.insertAdjacentElement("afterend", div);
}

/* ---------- overview ---------- */
async function renderOverview() {
  const s = await load("stats.json");
  const t = s.totals;
  const era = s.years.filter(y => +y.year >= 2022);
  const eraTotal = era.reduce((a, y) => a + y.total, 0);
  const eraDv = era.reduce((a, y) => a + y.dv, 0);
  const eraCount = era.reduce((a, y) => a + y.count, 0);
  const eraDvCount = era.reduce((a, y) => a + y.dv_count, 0);

  const eraShares = era.filter(y => y.total > 0).map(y => y.dv / y.total);
  const eraRange = eraShares.length
    ? `${(100 * Math.min(...eraShares)).toFixed(1)}–${(100 * Math.max(...eraShares)).toFixed(1)}%`
    : "—";
  document.getElementById("h-dvcount").textContent = eraRange;
  document.getElementById("h-dvdollars").textContent = fmtMoney(eraDv);
  document.getElementById("h-dvshare").textContent = pct(t.dv_share);
  const cards = [
    [pct(eraDv / eraTotal), "of 2022–2026 payment dollars are direct voucher"],
    [fmtMoney(eraDv), "uncontracted dollars since 2022"],
    [pct(eraDvCount / eraCount), "of 2022–2026 payment rows are DV — row counts mix summarized + individual rows"],
    [fmtMoney(t.total), "total payments traced, all years"],
    [t.payments_count.toLocaleString(), "payment records"],
    [s.contract_count.toLocaleString(), "contracts on file"],
    [(s.vendor_count || 0).toLocaleString(), "vendors paid"],
    [fmtMoney(t.unmatched), "contract number given but not found"],
  ];
  document.getElementById("statgrid").innerHTML = cards.map(c =>
    `<div class="stat"><div class="v">${c[0]}</div><div class="k">${c[1]}</div></div>`).join("");

  const recent = s.years.filter(y => +y.year >= 2000);
  const maxTotal = Math.max(...recent.map(y => y.total));
  document.getElementById("yearly").innerHTML = recent.map(y => {
    const w = Math.max(2, (y.total / maxTotal) * 100);
    const dvW = (y.dv / y.total) * w;
    return `<div class="yr"><div>${y.year}</div>
      <div class="bar" title="${y.year}: ${fmtMoney(y.total)} total, ${fmtMoney(y.dv)} direct voucher">
        <div class="contracted" style="width:${w}%"></div>
        <div class="dv" style="left:${w - dvW}%;width:${dvW}%"></div>
      </div>
      <div class="nums">${fmtMoney(y.total)} · DV ${pct(y.dv_share)}</div></div>`;
  }).join("") + `<p class="srcnote">Blue: payments tied to a contract number. Ochre: direct voucher. Bar width scales to the year's total.</p>` +
    `<p class="caveat-banner" style="margin-top:14px"><strong>Read the years carefully.</strong> The city summarizes payment data older than about two years into one row per vendor-contract-year, and rolls all of 1996–2002 into "2002" — this is documented dataset behavior, not missing coverage. Row <em>counts</em> are therefore not comparable across eras; only dollars are. In dollars the pattern is stark: direct vouchers are nearly absent before 2022 and ${eraRange} of every year since. Whether that reflects payment practice, recording practice, or how summarization treats uncontracted payments, the city's documentation does not say — and neither do we.</p>`;

  injectOverviewAdvisory();
  mountOverviewNotes();
  document.getElementById("srcnote").innerHTML =
    `Sources: City of Chicago open data — contracts dataset <code>rsxa-ify5</code> (${s.meta.sources.contracts.rows.toLocaleString()} rows) and payments dataset <code>s4vu-giwb</code> (${s.meta.sources.payments.rows.toLocaleString()} rows), snapshot built ${esc(s.meta.retrieved_at)}. The join key is the city's own contract number field.`;
}

/* ---------- uncontracted ---------- */
async function renderUncontracted() {
  const u = await load("uncontracted.json");
  document.querySelector("#dv-vendors tbody").innerHTML = u.top_vendors.slice(0, 40).map(v =>
    `<tr class="clickable" onclick="goVendor('${encodeURIComponent(v.key)}')"><td>${esc(cap(v.display))}</td>
     <td class="num">${fmtMoneyFull(v.dv)}</td>
     <td class="num">${v.total > 0 ? pct(v.dv / v.total) : "—"}</td></tr>`).join("");
  document.querySelector("#dv-payments tbody").innerHTML = u.large_payments.slice(0, 40).map(p =>
    `<tr><td>${esc(cap(p.display || p.vendor))}</td><td class="num">${fmtMoneyFull(p.amount)}</td>
     <td>${esc(p.date || "—")}${p.precision === "year" ? ' <span class="pill">year only</span>' : ""}</td>
     <td>${esc(cap(p.dept))}</td></tr>`).join("");
}

/* ---------- vendors ---------- */
let vindex = null, vdetails = null;
async function renderVendors() {
  ensureNoteCounts();
  const data = await load("vendors.json");
  vindex = data.vendors;
  const box = document.getElementById("vresults");
  const q = (document.getElementById("vsearch").value || "").trim().toUpperCase();
  let rows;
  if (q.length < 2) {
    rows = vindex.slice(0, 30);
    box.insertAdjacentHTML("beforebegin", "");
  } else {
    rows = vindex.filter(r => r[0].includes(q) || String(r[1]).toUpperCase().includes(q)).slice(0, 40);
  }
  box.innerHTML = rows.map(r =>
    `<div class="vrow" role="button" tabindex="0" aria-label="Open ${esc(cap(r[1]))}" onclick="goVendor('${encodeURIComponent(r[0])}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();goVendor('${encodeURIComponent(r[0])}')}">
       <div>${esc(cap(r[1]))}${noteBadge(r[0])}</div>
       <div class="amt">${fmtMoney(r[2])}</div>
       <div class="dv">DV ${r[2] > 0 ? pct(r[3] / r[2]) : "—"}</div>
       <div class="cnt">${r[4].toLocaleString()} payments</div>
     </div>`).join("") || `<p class="explain">No vendors match — try a shorter fragment.</p>`;
}
document.addEventListener("input", (e) => { if (e.target.id === "vsearch") renderVendors(); });

window.goVendor = function (encKey) {
  location.hash = "vendors/" + encKey;
};

window.openVendor = async function (key) {
  if (!vindex) await renderVendors();
  if (!vdetails) vdetails = (await load("vendor_details.json")).vendors;
  const box = document.getElementById("vdetail");
  const v = vdetails[key];
  if (!v) {
    const idx = (vindex || []).find(r => r[0] === key);
    box.classList.remove("hidden");
    box.innerHTML = `<h3>${esc(cap(idx ? idx[1] : key))}</h3>
      <p class="sub">${idx ? `${idx[4].toLocaleString()} payments · ${fmtMoneyFull(idx[2])} total · ${fmtMoneyFull(idx[3])} direct voucher` : ""}</p>
      <p class="explain">Full contract-by-contract detail is precomputed for the largest vendors; this vendor's payments are smaller in aggregate. The totals above are exact — they come from the same pipeline — and they are included in every aggregate on this site.</p>`;
    mountVendorNotes(box, { targetType: "vendor", targetKey: key, targetLabel: idx ? cap(idx[1]) : key });
    return;
  }
  const years = Object.entries(v.years).sort();
  const maxY = Math.max(...years.map(([, y]) => y.total), 1);
  const adv = ADVISORY[key];
  box.classList.remove("hidden");
  box.innerHTML = `
    <h3>${esc(cap(v.display))}</h3>
    <p class="sub">${v.count.toLocaleString()} payments · ${fmtMoneyFull(v.total)} total · ${fmtMoneyFull(v.dv)} direct voucher (${pct(v.dv_share)})</p>
    <div class="faces">
      <div class="face contracts">
        <h4>◐ Contracts face — what the city awarded</h4>
        ${v.contracts.length ? `<table class="mini" tabindex="0"><thead><tr><th>Contract</th><th>Type</th><th class="num">Award + mods</th><th>First approved</th><th>Rows</th></tr></thead><tbody>
          ${v.contracts.map(c => `<tr><td title="${esc(c.description)}">${esc(c.number)}</td><td>${esc(cap(c.type))}</td>
            <td class="num" title="${esc(`Signed sum of all visible award/modification rows. Initial award row: ${fmtMoneyExact(c.initial_award_amount)}. Latest register action ${c.latest_action_date || "date unknown"}: ${fmtMoneyExact(c.latest_action_amount)}.`)}">${fmtMoney(c.award_amount)}</td><td>${esc(c.approval_date || "—")}</td><td>${c.revisions}</td></tr>`).join("")}
        </tbody></table>` : `<p class="explain">No contracts in the contract dataset under the numbers this vendor's payments cite — or none at all.</p>`}
      </div>
      <div class="face payments">
        <h4>◑ Payments face — what the city actually paid</h4>
        <table class="mini" tabindex="0"><thead><tr><th class="num">Amount</th><th>Date</th><th>Contract</th></tr></thead><tbody>
          ${v.top_payments.map(p => `<tr><td class="num">${fmtMoneyFull(p.amount)}</td>
            <td>${esc(p.date || "—")}${p.precision === "year" ? ' <span class="pill">year only</span>' : ""}</td>
            <td>${p.contract === "DV" || !p.contract ? "<strong>DV</strong>" : esc(p.contract)}</td></tr>`).join("")}
        </tbody></table>
        <h4 style="margin-top:14px">Year by year</h4>
        ${years.map(([yr, y]) => `<div class="yr"><div>${yr}</div>
          <div class="bar"><div class="contracted" style="width:${Math.max(2, y.total / maxY * 100)}%"></div>
          <div class="dv" style="left:${(y.total / maxY * 100) - (y.dv / maxY * 100)}%;width:${y.dv / maxY * 100}%"></div></div>
          <div class="nums">${fmtMoney(y.total)}</div></div>`).join("")}
      </div>
    </div>
    ${adv ? `<div class="advisory"><span class="tag">Advisory — model-generated, not evidence</span>
      <p>${esc(adv)}</p></div>` : ""}
    <p class="srcnote">Amounts aggregate the city's published payment rows. Contract award totals are signed sums across the visible award and modification rows in the city's contract register; negative modifications reduce the total, and a $0 blanket contract can mean “depends upon requirements,” not cancellation. Vendor name variants are normalized (case, punctuation, corporate suffixes) — grouping is approximate and labeled as such.</p>`;
  mountVendorNotes(box, { targetType: "vendor", targetKey: key, targetLabel: cap(v.display) });
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  box.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
};

/* ---------- departments ---------- */
async function renderDepartments() {
  const d = await load("departments.json");
  document.querySelector("#depttable tbody").innerHTML = d.departments.map(x =>
    `<tr><td>${esc(cap(x.name))}</td><td class="num">${fmtMoneyFull(x.total)}</td>
     <td class="num">${fmtMoneyFull(x.dv)}</td><td class="num">${pct(x.dv_share)}</td>
     <td class="num">${x.count.toLocaleString()}</td></tr>`).join("");
}

/* ---------- awards ---------- */
async function renderAwards() {
  const a = await load("awards.json");
  document.querySelector("#awardtable tbody").innerHTML = a.recent.map(c =>
    `<tr><td>${esc(c.approval_date)}</td><td title="${esc(c.description)}">${esc(c.number)}</td>
     <td>${esc(cap(c.vendor))}</td><td>${esc(cap(c.department))}</td>
     <td class="num" title="Visible award plus signed modifications: ${esc(fmtMoneyExact(c.award_amount))}">${fmtMoney(c.initial_award_amount)}</td></tr>`).join("");
}

/* ---------- markets ---------- */
const SF_PATH_META = {
  register_matched_contract: ["Register-matched contract", "#1f3a5f"],
  contract_key_not_in_register: ["Contract key missing from register", "#b3432b"],
  direct_payment: ["Direct payment path", "#8a5a2b"],
  uncontracted_purchase_order: ["Uncontracted purchase order", "#646a72"],
};
const SF_PATH_ORDER = Object.keys(SF_PATH_META);
const safeExternalUrl = (value) => /^https:\/\//.test(String(value || "")) ? String(value) : "#";

function marketMetric(value, label) {
  return `<div class="stat"><div class="v">${value}</div><div class="k">${label}</div></div>`;
}

function sfSimpleTable(rows, firstHeader, firstKey) {
  return `<table class="markettable"><thead><tr><th>${firstHeader}</th><th class="num">Rows</th><th class="num">Dollars</th></tr></thead><tbody>
    ${rows.map((row) => `<tr><td>${esc(row[firstKey])}</td><td class="num">${row.rows.toLocaleString()}</td><td class="num">${fmtMoneyExact(row.dollars)}</td></tr>`).join("")}
  </tbody></table>`;
}

async function renderMarkets() {
  const index = document.getElementById("market-index");
  const detail = document.getElementById("sf-market");
  index.innerHTML = `<p class="explain">Loading market evidence…</p>`;
  try {
    const [chicago, sf] = await Promise.all([
      load("stats.json"),
      load("markets/san-francisco/validation.json"),
    ]);
    const totals = sf.totals;
    const join = sf.joinEvidence;
    const sourceEvidence = sf.sourceEvidence;
    const invariantsPassed = sf.invariants.filter((item) => item.ok).length;
    const invariantSummary = `${invariantsPassed}/${sf.invariants.length}`;
    const paymentTimestamp = sourceEvidence.paymentSystemTimestamps || {};
    const sameTimestamp = paymentTimestamp.min_created && paymentTimestamp.min_created === paymentTimestamp.max_created &&
      paymentTimestamp.min_updated === paymentTimestamp.max_updated && paymentTimestamp.min_created === paymentTimestamp.min_updated;

    index.innerHTML = `<div class="market-grid">
      <article class="market-card market-card-live">
        <div class="market-card-head">
          <span class="market-status status-live">Live ledger</span>
          <h3>Chicago</h3>
        </div>
        <p>First Janus market. Frozen reproducible ledger plus live publication watching and moderated reader evidence.</p>
        <div class="market-stats">
          ${marketMetric(chicago.totals.payments_count.toLocaleString(), "payment records in the frozen ledger")}
          ${marketMetric(fmtMoney(chicago.totals.total), "payment dollars traced")}
          ${marketMetric("Live", "publication watcher and annotations")}
        </div>
        <p class="market-links"><a href="#overview">Open the live ledger</a> · <a href="#method">Inspect the method</a></p>
      </article>
      <article class="market-card">
        <div class="market-card-head">
          <span class="market-status status-validated">Validated adapter</span>
          <h3>San Francisco</h3>
        </div>
        <p>FY${esc(sf.scope.paymentsFiscalYears[0])} validation slice only. This is evidence that the adapter boundary works — not explorer coverage, market switching, or a live watcher.</p>
        <div class="market-stats">
          ${marketMetric(totals.paymentRows.toLocaleString(), "voucher distribution lines")}
          ${marketMetric(fmtMoney(totals.paymentDollars), "voucher distribution dollars in the slice")}
          ${marketMetric((join.matchRates.dollars * 100).toFixed(4) + "%", "of contract-keyed dollars match the register")}
        </div>
        <p class="market-links"><button type="button" class="linklike" data-scroll-target="sf-evidence">Inspect the adapter evidence</button></p>
      </article>
    </div>`;

    const pathRows = SF_PATH_ORDER.map((key) => ({ key, label: SF_PATH_META[key][0], color: SF_PATH_META[key][1], ...totals.paths[key] }));
    const partitionLabel = pathRows.map((row) => `${row.label}: ${(100 * row.dollars / totals.paymentDollars).toFixed(3)}% of dollars`).join("; ");
    const partitionBar = `<div class="partitionbar" role="img" aria-label="${esc(partitionLabel)}">
      ${pathRows.map((row) => `<span title="${esc(row.label)} — ${fmtMoneyExact(row.dollars)}" style="width:${(100 * row.dollars / totals.paymentDollars).toFixed(5)}%;background:${row.color}"></span>`).join("")}
    </div>`;
    const partitionTable = `<table class="markettable partition-table"><thead><tr><th>Payment path</th><th class="num">Rows</th><th class="num">Dollars</th><th class="num">Dollar share</th></tr></thead><tbody>
      ${pathRows.map((row) => `<tr><td><span class="swatch" style="background:${row.color}"></span>${esc(row.label)}</td><td class="num">${row.rows.toLocaleString()}</td><td class="num">${fmtMoneyExact(row.dollars)}</td><td class="num">${(100 * row.dollars / totals.paymentDollars).toFixed(3)}%</td></tr>`).join("")}
    </tbody></table>`;

    const artifacts = sf.snapshots;
    const datasetLinks = sourceEvidence.datasets;
    const timestampText = sameTimestamp
      ? `All ${Number(paymentTimestamp.rows).toLocaleString()} payment rows carried the same Socrata row timestamp: ${esc(paymentTimestamp.min_created)}.`
      : "Payment row timestamps did not collapse to one publication timestamp in this artifact.";

    detail.innerHTML = `<section class="market-detail" id="sf-evidence" aria-labelledby="sf-evidence-title">
      <div class="market-detail-head">
        <div>
          <p class="eyebrow">Validated adapter · not live coverage</p>
          <h2 id="sf-evidence-title">San Francisco · FY${esc(sf.scope.paymentsFiscalYears[0])} evidence slice</h2>
        </div>
        <a class="artifact-link" href="data/markets/san-francisco/validation.json" target="_blank" rel="noopener">validation.json</a>
      </div>
      <p class="explain">Generated ${esc(sf.generatedAt)} from immutable compressed snapshots. It validates the adapter boundary and join evidence only. There is no San Francisco market switcher, full explorer, annotation namespace, or live watcher yet.</p>

      <div class="market-proof-grid">
        ${marketMetric(totals.paymentRowsWithContractKey.toLocaleString(), "lines carry a contract key")}
        ${marketMetric(fmtMoneyExact(totals.paymentDollarsWithContractKey), "contract-keyed dollars")}
        ${marketMetric((join.matchRates.rows * 100).toFixed(4) + "%", "row-weighted register match")}
        ${marketMetric((join.matchRates.dollars * 100).toFixed(4) + "%", "dollar-weighted register match")}
        ${marketMetric(join.contractRows.toLocaleString(), "supplier-contract constituent rows")}
        ${marketMetric(join.distinctRegisterKeys.toLocaleString(), "distinct register keys")}
        ${marketMetric(invariantSummary, "published invariants pass")}
        ${marketMetric("Snapshot diff", "required publication mode")}
      </div>

      <h3>Payment-path partition <span class="h2note">exact dollar shares; tiny segments may be visually indistinguishable</span></h3>
      ${partitionBar}
      <div class="table-scroll" tabindex="0">${partitionTable}</div>
      <p class="srcnote">The Direct Payments label is San Francisco's own source-system path. It is not the same taxonomy as Chicago's <code>DV</code> marker and is not evidence of impropriety.</p>

      <div class="evidence-grid">
        <article class="evidence-card">
          <h3>Why Chicago's watcher does not transfer</h3>
          <p>${timestampText} DataSF republishes the extract as a full replacement, so Socrata row IDs and row system timestamps are publication-local provenance rather than stable row identity.</p>
          <p>The adapter therefore freezes compressed snapshots, hashes canonical row multisets, and diffs multisets. A changed row appears mechanically as one removed and one added canonical instance; the diff does not pretend to prove an in-place edit.</p>
          <p class="market-links"><a href="${esc(safeExternalUrl(sourceEvidence.paymentSystemTimestampQuery))}" target="_blank" rel="noopener">Inspect the timestamp aggregate</a></p>
        </article>
        <article class="evidence-card">
          <h3>Frozen snapshot identity</h3>
          <dl class="hashlist">
            <div><dt>Payments rows</dt><dd>${artifacts.payments.rows.toLocaleString()} lines · ${artifacts.payments.distinctCanonicalRows.toLocaleString()} distinct canonical rows</dd></div>
            <div><dt>Payments multiset</dt><dd><code>${esc(artifacts.payments.canonicalRowMultisetSha256)}</code></dd></div>
            <div><dt>Contracts rows</dt><dd>${artifacts.contracts.rows.toLocaleString()} rows · ${artifacts.contracts.distinctCanonicalRows.toLocaleString()} distinct canonical rows</dd></div>
            <div><dt>Contracts multiset</dt><dd><code>${esc(artifacts.contracts.canonicalRowMultisetSha256)}</code></dd></div>
          </dl>
        </article>
      </div>

      <div class="evidence-grid">
        <article class="evidence-card">
          <h3>Join evidence</h3>
          <p>${join.matchedRows.toLocaleString()} lines / ${fmtMoneyExact(join.matchedDollars)} match a Supplier Contracts register key. ${join.unmatchedRows.toLocaleString()} lines / ${fmtMoneyExact(join.unmatchedDollars)} cite keys missing from that register and are counted separately.</p>
          <p>Supplier Contracts are project-team constituent rows, not one row per contract: ${join.contractRows.toLocaleString()} rows collapse to ${join.distinctRegisterKeys.toLocaleString()} distinct keys; the largest key has ${join.registerRowsPerKeyMax.toLocaleString()} constituent rows.</p>
          <p class="market-links"><a href="${esc(safeExternalUrl(datasetLinks.contracts.landingUrl))}" target="_blank" rel="noopener">Supplier Contracts source</a> · <a href="${esc(safeExternalUrl(datasetLinks.payments.landingUrl))}" target="_blank" rel="noopener">Vendor Payments source</a></p>
        </article>
        <article class="evidence-card">
          <h3>Independent source checks</h3>
          <p>Validation compared the frozen slice with independent Socrata aggregate reads at generation time. All published invariants pass: row counts, dollar totals, path partitions, keyed-row accounting, contract cardinality and canonical hash coverage.</p>
          <p class="market-links"><a href="${esc(safeExternalUrl(datasetLinks.payments.aggregateQuery))}" target="_blank" rel="noopener">Payment aggregate query</a> · <a href="${esc(safeExternalUrl(datasetLinks.contracts.aggregateQuery))}" target="_blank" rel="noopener">Contract aggregate query</a></p>
        </article>
      </div>

      <h3>Largest direct-payment vendors and departments <span class="h2note">context, not accusation</span></h3>
      <div class="cols">
        <div>
          <h4>Vendors</h4>
          <div class="table-scroll" tabindex="0">${sfSimpleTable(sf.directPaymentEvidence.topVendors.slice(0, 8), "Vendor", "vendor")}</div>
        </div>
        <div>
          <h4>Departments</h4>
          <div class="table-scroll" tabindex="0">${sfSimpleTable(sf.directPaymentEvidence.topDepartments.slice(0, 8), "Department", "department")}</div>
        </div>
      </div>

      <h3>Largest unmatched contract keys</h3>
      <div class="table-scroll" tabindex="0">${sfSimpleTable(join.topUnmatchedContractKeys.slice(0, 8), "Contract key", "contractNumber")}</div>

      <h3>Caveats carried forward</h3>
      <ul class="market-caveats">${sf.caveats.map((item) => `<li>${esc(item)}</li>`).join("")}</ul>
    </section>`;
  } catch (error) {
    index.innerHTML = `<p class="explain">Market evidence is unavailable: ${esc(error.message)}. The static Chicago ledger remains available from Overview.</p>`;
    detail.innerHTML = "";
  }
}

/* ---------- method ---------- */
async function renderMethod() {
  const s = await load("stats.json");
  const m = s.methods, dp = s.date_precision;
  document.getElementById("method-body").innerHTML = `<div class="method">
    <h3>What Janus is</h3>
    <p>Public finance often publishes <strong>contracts</strong> and <strong>payments</strong> as separate datasets. Chicago is the first Janus ledger: the city publishes both, but nobody at the city joins them. Janus reads both, ties each payment to the contract number the city itself recorded — or records, just as faithfully, that there wasn't one.</p>
    <h3>First market, not a one-city brand</h3>
    <p>Chicago is the first market and currently the only live ledger. Janus does not claim multi-city explorer support yet. San Francisco has a validated adapter slice — visible in <a href="#markets">Markets</a> — but a second live ledger must still earn the same evidence chain: complete source adapter, frozen snapshot, mechanical join artifacts, publication watcher, provenance and annotation namespace. The product boundary is broader than Chicago; the current coverage claim is not.</p>
    <h3>The join, exactly as computed</h3>
    <div class="kv"><table>
      <tr><td>Payments tied to a contract number that exists in the register</td><td class="num">${(m.contract_number_exact || 0).toLocaleString()}</td></tr>
      <tr><td>Payments marked <code>DV</code> (direct voucher — no contract number)</td><td class="num">${(m.direct_voucher || 0).toLocaleString()}</td></tr>
      <tr><td>Payments citing a contract number not found in the register</td><td class="num">${(m.unmatched_number || 0).toLocaleString()}</td></tr>
      <tr><td>Check dates carrying year-only precision in the source</td><td class="num">${(dp.year || 0).toLocaleString()}</td></tr>
      <tr><td>Check dates with full day precision</td><td class="num">${(dp.day || 0).toLocaleString()}</td></tr>
    </table></div>
    <h3>Caveats we do not hide</h3>
    <ul>
      <li><strong>The eras are not comparable — by design.</strong> The city documents that payment data older than about two years is summarized into one row per vendor-contract-year, and that all of 1996–2002 is rolled into the year "2002". Older rows are year-precision because they are rollups, not because the day was lost. Row counts and transaction shares are therefore not comparable across eras; dollar amounts are. In dollars, direct vouchers are nearly absent before 2022 and 41–46% of every year since — whether that reflects payment practice, recording practice, or how summarization treats uncontracted payments, the documentation does not say.</li>
      <li><strong>DV is not wrongdoing.</strong> Direct vouchers are a legitimate payment instrument — small one-off purchases, emergency payments, refunds, delegate-agency pass-throughs. What Janus shows is the shape of the record, not a verdict.</li>
      <li><strong>Vendor grouping is approximate.</strong> Names are normalized for case, punctuation and corporate suffixes. Two spellings of one vendor merge; occasionally two vendors may share a normalized key.</li>
      <li><strong>Dates are uneven.</strong> Many rows carry only a year. We never invent a day — year-precision dates are labeled wherever shown.</li>
      <li><strong>The register has gaps.</strong> ${(m.unmatched_number || 0).toLocaleString()} payments cite contract numbers absent from the contracts dataset. They are counted separately, never folded into either face.</li>
      <li><strong>Contract award totals are visible signed rollups, not guaranteed ceilings.</strong> Chicago publishes original awards and modifications as rows in one register. Janus sums the visible signed <code>award_amount</code> rows for each contract number; negative modifications reduce the total. A $0 blanket contract can be a depends-upon-requirements contract rather than a cancelled one, and incomplete legacy rows can make older rollups incomplete. The awards feed uses revision-zero initial rows only.</li>
      <li><strong>Contracted dollars skew large.</strong> Big-ticket payments are usually contracted, which is why the DV share of <em>dollars</em> is lower than the DV share of <em>transactions</em>. Both numbers are always shown side by side.</li>
    </ul>
    <h3>Provenance</h3>
    <p>Contracts: <code>data.cityofchicago.org</code> dataset <code>rsxa-ify5</code> (${s.meta.sources.contracts.rows.toLocaleString()} rows). Payments: dataset <code>s4vu-giwb</code> (${s.meta.sources.payments.rows.toLocaleString()} rows). Snapshot built ${esc(s.meta.retrieved_at)} over the city's public Socrata API; the raw snapshot files live in the repo's data directory. All figures are deterministic aggregations — recompute them with <code>pipeline/build.py</code>. Passages labeled <em>advisory</em> are generated by Fireworks Nexus models over those deterministic numbers; they interpret, they never measure.</p>
    <h3>Live portal deltas</h3>
    <p>The frozen figures above never move unless the whole pipeline is rerun and republished. Separately, the Convex watcher checks the two dataset metadata records every six hours. When the payments dataset passes the stored watermark, it reads Socrata's row-level <code>:created_at</code> and <code>:updated_at</code> system fields and stores a compact publication batch: aggregate counts and dollars, the direct-voucher and non-DV split, net row/dollar movement, chronological samples, non-DV evidence rows and clickable source row IDs. It does not mirror the payment dataset. Gross created/revised activity and net movement are shown as an accounting bridge; when a batch has no revisions, the bridge can mechanically infer the count and signed dollar total of removed rows, but not which rows they were. Separately, a small frozen-snapshot evidence artifact can mark a replacement candidate when a voucher and every visible field match exactly once before and after republication. Socrata exposes no deletion log, so even then Janus says candidate, not proven pairing.</p>
    <h3>Lineage</h3>
    <p>Janus applies the evidence discipline of the author's earlier civic-transparency work (append-only records, source-row provenance, measured-vs-estimated labeling) to a new domain: municipal finance. No code was copied; the datasets, problem model and surfaces are new.</p>
  </div>`;
}

route();
