/**
 * Janus reader notes — the moderated annotations layer.
 *
 * Readers add context, corrections, or questions beside a ledger entry.
 * Nothing is public until a moderator approves it; the queue length is itself
 * public. Everything degrades silently: without a configured Convex deployment
 * the section simply never appears, and the static mirror stays complete.
 *
 * The live moment is reactive by construction — approve a note in the
 * moderation queue and it appears in every open browser without a refresh.
 */

const CONVEX_BUNDLE = "https://cdn.jsdelivr.net/npm/convex@1.52.0/dist/browser.bundle.js";
const CONVEX_BUNDLE_INTEGRITY = "sha384-iByzafxfKX+f354s/rkxnJ6jufud6PmlO/0W0S66fQGke5NqUTgWo5aKokJGoQmr";
const CONNECT_TIMEOUT_MS = 10_000;

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmtTime = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium" });

const KIND_LABEL = { context: "Context", correction: "Correction", question: "Question" };

function evidenceHtml(evidence, className = "note-evidence") {
  if (!evidence) return "";
  let linked = null;
  try {
    const url = new URL(evidence);
    if (url.protocol === "https:" || url.protocol === "http:") linked = url.href;
  } catch { /* source references do not have to be URLs */ }
  return `<p class="${className}">Evidence/source: ${linked
    ? `<a href="${esc(linked)}" target="_blank" rel="noopener nofollow">${esc(evidence)}</a>`
    : esc(evidence)}</p>`;
}

let clientPromise = null;
// Only one vendor detail is visible at a time; re-rendering wipes the DOM but
// not the client's subscriptions, so every mount retires the previous ones.
let activeSubs = [];

/** Load the Convex browser bundle once, or null when unconfigured/unreachable. */
function getClient() {
  if (clientPromise) return clientPromise;
  clientPromise = (async () => {
    const url = document.querySelector('meta[name="janus-convex-url"]')?.content?.trim();
    if (!url) return null;
    try {
      await Promise.race([
        new Promise((resolve, reject) => {
          const s = document.createElement("script");
          s.src = CONVEX_BUNDLE;
          s.integrity = CONVEX_BUNDLE_INTEGRITY;
          s.crossOrigin = "anonymous";
          s.onload = resolve;
          s.onerror = () => reject(new Error("bundle failed to load"));
          document.head.appendChild(s);
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timed out")), CONNECT_TIMEOUT_MS)),
      ]);
      return new window.convex.ConvexClient(url);
    } catch {
      return null;
    }
  })();
  return clientPromise;
}

/**
 * Mount the reader-notes section inside a vendor detail container.
 * @param {HTMLElement} anchor element after which the section is inserted
 * @param {{targetType:string, targetKey:string, targetLabel:string}} target
 */
export async function mountAnnotations(anchor, target) {
  const client = await getClient();
  if (!client || !anchor.isConnected) return; // static mirror stays pure

  for (const u of activeSubs) { try { u(); } catch { /* already closed */ } }
  activeSubs = [];

  const section = document.createElement("section");
  section.className = "notes";
  section.innerHTML = `
    <h4>Reader notes <span class="notes-queue" title="Notes awaiting moderation"></span></h4>
    <p class="explain">Readers add context, corrections and questions beside this entry. Nothing
      appears here until a moderator approves it — the queue is public, the record stays clean.</p>
    <div class="notes-list"><p class="explain">Loading notes…</p></div>
    <details class="notes-write">
      <summary>Add a note</summary>
      <form class="notes-form">
        <label class="notes-kind-label">This is a
          <select name="kind">
            <option value="context">context</option>
            <option value="correction">correction</option>
            <option value="question">question</option>
          </select>
        </label>
        <textarea name="body" rows="4" maxlength="2000" required
          placeholder="What should a reader know about this entry? Sources help. 20 characters minimum."></textarea>
        <input name="evidence" type="text" maxlength="300"
          placeholder="Evidence/source (optional — URL, dataset row, statute, document)" autocomplete="off" />
        <div class="notes-row">
          <input name="name" type="text" maxlength="60" placeholder="Name (optional)" autocomplete="off" />
          <input name="hp" type="text" class="notes-hp" tabindex="-1" autocomplete="off" aria-hidden="true" />
          <button type="submit">Submit for review</button>
        </div>
        <p class="notes-status" role="status"></p>
      </form>
    </details>`;
  anchor.insertAdjacentElement("beforeend", section);

  const listEl = section.querySelector(".notes-list");
  const queueEl = section.querySelector(".notes-queue");

  const renderNotes = (notes) => {
    listEl.innerHTML = notes.length
      ? notes.map((n) => `
        <div class="note">
          <div class="note-head"><span class="pill pill-${esc(n.kind)}">${esc(KIND_LABEL[n.kind] || n.kind)}</span>
            <span class="note-who">${esc(n.name)} · ${esc(fmtTime(n.submittedAt))}</span></div>
          <div class="note-body">${esc(n.body)}</div>
          ${evidenceHtml(n.evidence)}
        </div>`).join("")
      : `<p class="explain">No reader notes yet.</p>`;
  };

  activeSubs.push(client.onUpdate("annotations:listApproved",
    { targetType: target.targetType, targetKey: target.targetKey },
    (notes) => { if (listEl.isConnected) renderNotes(notes); },
    () => { if (listEl.isConnected) listEl.innerHTML = `<p class="explain">Notes feed disconnected.</p>`; }));

  activeSubs.push(client.onUpdate("annotations:pendingCount", {},
    (n) => { if (queueEl.isConnected) queueEl.textContent = n > 0 ? `· ${n} awaiting review` : ""; },
    () => {}));

  const form = section.querySelector("form");
  const status = section.querySelector(".notes-status");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector("button");
    btn.disabled = true;
    status.textContent = "";
    try {
      const r = await client.mutation("annotations:submit", {
        targetType: target.targetType,
        targetKey: target.targetKey,
        targetLabel: target.targetLabel,
        kind: form.kind.value,
        body: form.body.value,
        evidence: form.evidence.value || undefined,
        name: form.name.value || undefined,
        honeypot: form.hp.value || undefined,
      });
      if (r === "full") {
        status.textContent = "The review queue is full right now — please try again later.";
      } else {
        status.textContent = "In the review queue. The ledger is moderated: nothing appears until a moderator approves it.";
        form.reset();
      }
    } catch (err) {
      status.textContent = err.message?.replace(/^\[.*?\]\s*/, "") || "Submission failed — try again.";
    } finally {
      btn.disabled = false;
    }
  });
}

/**
 * Mount the "Latest reader notes" feed on the overview. Reactive — a new
 * approved note surfaces here in every open browser, next to the source watch.
 * @param {HTMLElement} after element to insert the section after
 */
export async function mountRecentNotes(after) {
  const client = await getClient();
  if (!client || !after.isConnected) return;

  const section = document.createElement("section");
  section.id = "reader-notes";
  section.className = "notes-feed";
  section.innerHTML = `
    <h2>Reader notes <span class="notes-feed-live">live</span></h2>
    <p class="explain">Context, corrections and questions readers attach to ledger entries — moderated before publication, delivered to every open browser the moment they are approved.</p>
    <div class="notes-feed-list"><p class="explain">Loading…</p></div>
    <div class="moderation-log"><p class="explain">Loading the public moderation ledger…</p></div>`;
  after.insertAdjacentElement("afterend", section);

  const listEl = section.querySelector(".notes-feed-list");
  const render = (notes) => {
    listEl.innerHTML = notes.length
      ? notes.map((n) => {
          const href = n.targetType === "vendor" ? `#vendors/${encodeURIComponent(n.targetKey)}` : null;
          const label = esc(n.targetLabel);
          return `<div class="feed-note">
            <span class="pill pill-${esc(n.kind)}">${esc(KIND_LABEL[n.kind] || n.kind)}</span>
            <span class="feed-target">${href ? `<a href="${href}">${label}</a>` : label}</span>
            <span class="feed-body">${esc(n.body.length > 220 ? n.body.slice(0, 217) + "…" : n.body)}</span>
            ${evidenceHtml(n.evidence, "feed-evidence")}
            <span class="feed-who">${esc(n.name)} · ${esc(fmtTime(n.submittedAt))}</span>
          </div>`;
        }).join("")
      : `<p class="explain">No published notes yet — be the first to add one from any vendor page.</p>`;
  };

  client.onUpdate("annotations:recentApproved", {},
    (notes) => { if (listEl.isConnected) render(notes); },
    () => { if (listEl.isConnected) listEl.innerHTML = `<p class="explain">Notes feed disconnected.</p>`; });

  const modEl = section.querySelector(".moderation-log");
  const renderModeration = (summary) => {
    const count = (n) => n.toLocaleString();
    const events = summary.events.map((event) => `<li>
      <strong class="mod-decision mod-${esc(event.decision)}">${esc(event.decision)}</strong>
      ${esc(KIND_LABEL[event.kind] || event.kind)} on <span class="mod-target">${esc(event.targetLabel)}</span>
      <span class="mod-when">${esc(fmtTime(event.moderatedAt))}</span>
    </li>`).join("");
    modEl.innerHTML = `
      <p class="moderation-counts">Public moderation ledger: ${count(summary.approved)} approved · ${count(summary.rejected)} rejected · ${count(summary.pending)} awaiting review. Decisions are visible; rejected text is not.${summary.capped ? " Counts may be truncated at 1,000 per status." : ""}</p>
      ${events ? `<details class="moderation-events"><summary>Recent moderation decisions</summary><ol>${events}</ol></details>` : ""}`;
  };
  client.onUpdate("annotations:moderationSummary", {},
    (summary) => { if (modEl.isConnected) renderModeration(summary); },
    () => { if (modEl.isConnected) modEl.innerHTML = `<p class="explain">Moderation ledger disconnected.</p>`; });
}

/* ---------- approved-count badges (vendor list) ---------- */

const noteCounts = new Map();
let countsStarted = false;
let countsListener = null;

/** Current approved-note count for a target, or 0. Synchronous — fed by the shared subscription. */
export function noteCountFor(targetKey) {
  return noteCounts.get(targetKey) || 0;
}

/**
 * Start the shared approved-counts subscription once. `onUpdate` fires after
 * every change so list views can repaint badges. No-op without Convex.
 */
export async function startNoteCounts(onUpdate) {
  countsListener = onUpdate;
  if (countsStarted) return;
  countsStarted = true;
  const client = await getClient();
  if (!client) return;
  client.onUpdate("annotations:approvedCounts", {},
    (rows) => {
      noteCounts.clear();
      for (const r of rows) {
        if (r.targetType === "vendor") noteCounts.set(r.targetKey, r.count);
      }
      if (countsListener) countsListener();
    },
    () => {});
}
