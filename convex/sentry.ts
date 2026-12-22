/**
 * Best-effort, backend-only signal to Sentry — no SDK, no sessions, no user
 * data, nothing from the request. One sanitized static event per portal check
 * that fails, and one when a later check recovers. Delivered over Sentry's
 * documented HTTPS envelope ingestion endpoint. Disabled entirely when
 * SENTRY_DSN is unset.
 *
 * DSN shape accepted: https://<32-hex public key>@<host>.ingest[.region].sentry.io/<numeric project id>
 * Anything else is ignored rather than trusted.
 */

import { v } from "convex/values";
import { env, internalAction } from "./_generated/server";

const DSN_HOST = /^[a-z0-9-]+\.ingest(?:\.[a-z0-9-]+)?\.sentry\.io$/;
const PUBLIC_KEY = /^[0-9a-f]{32}$/i;
const TIMEOUT_MS = 5_000;

export function parseDsn(dsn: string | undefined):
  | { endpoint: string; key: string }
  | null {
  if (!dsn) return null;
  let url: URL;
  try {
    url = new URL(dsn);
  } catch {
    return null;
  }
  const project = url.pathname.replace(/\//g, "");
  if (
    url.protocol !== "https:" ||
    !/^\/\d+\/?$/.test(url.pathname) ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    !DSN_HOST.test(url.hostname) ||
    !PUBLIC_KEY.test(url.username) ||
    !/^\d+$/.test(project)
  ) {
    return null;
  }
  return {
    key: url.username,
    endpoint: `${url.origin}/api/${project}/envelope/?sentry_version=7&sentry_client=janus-watch%2F1.0&sentry_key=${url.username}`,
  };
}

export type SentryLevel = "error" | "info";
export type SentryEventContext = { failureKind?: string };

/** Fire-and-forget: resolves false instead of throwing on any failure. */
export async function reportEvent(
  message: string,
  level: SentryLevel = "error",
  context: SentryEventContext = {},
  dsn?: string,
): Promise<boolean> {
  const configured = dsn ?? env.SENTRY_DSN;
  const parsed = parseDsn(configured);
  if (!parsed) {
    // A DSN that is set but unrecognized would otherwise disable reporting
    // with no trace — surface it in the deployment logs instead.
    if (configured) {
      console.error(
        "SENTRY_DSN is set but is not a recognized Sentry DSN; Sentry reports are disabled",
      );
    }
    return false;
  }
  const failureKind = context.failureKind && /^[a-z0-9-]{1,40}$/.test(context.failureKind)
    ? context.failureKind
    : undefined;
  const eventId = crypto.randomUUID().replace(/-/g, "");
  const envelope = [
    JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString() }),
    JSON.stringify({ type: "event", content_type: "application/json" }),
    JSON.stringify({
      event_id: eventId,
      message,
      level,
      platform: "other",
      timestamp: Date.now() / 1000,
      tags: {
        subsystem: "janus-source-watch",
        ...(failureKind ? { failure_kind: failureKind } : {}),
      },
      ...(failureKind ? { fingerprint: ["janus-source-check", failureKind] } : {}),
    }),
  ].join("\n");
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(parsed.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body: envelope,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Internal: send one event so a deployment's Sentry wiring can be checked
 * end to end — `npx convex run sentry:verify --prod`. Returns whether the
 * ingestion endpoint accepted it; false when the DSN is unset or unusable.
 */
export const verify = internalAction({
  args: {},
  returns: v.boolean(),
  handler: () => reportEvent("Janus Sentry verification event"),
});
