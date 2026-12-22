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
const CRON_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const CRON_ENVIRONMENT = /^[A-Za-z0-9_.-]{1,64}$/;
const CHECK_IN_ID = /^[0-9a-f]{32}$/i;
const TIMEOUT_MS = 5_000;

export function parseDsn(dsn: string | undefined):
  | { endpoint: string; key: string; project: string; origin: string }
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
    project,
    origin: url.origin,
    endpoint: `${url.origin}/api/${project}/envelope/?sentry_version=7&sentry_client=janus-watch%2F1.0&sentry_key=${url.username}`,
  };
}

export function parseCronSlug(slug: string | undefined): string | null {
  if (!slug) return null;
  return CRON_SLUG.test(slug) ? slug : null;
}

async function postWithTimeout(input: string, init: RequestInit): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const res = await fetch(input, {
      ...init,
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    return res.ok;
  } catch {
    return false;
  }
}

function parsedDsnOrLog(dsn: string | undefined) {
  const parsed = parseDsn(dsn);
  if (!parsed && dsn) {
    // A DSN that is set but unrecognized would otherwise disable reporting
    // with no trace — surface it in the deployment logs instead.
    console.error(
      "SENTRY_DSN is set but is not a recognized Sentry DSN; Sentry reports are disabled",
    );
  }
  return parsed;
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
  const parsed = parsedDsnOrLog(configured);
  if (!parsed) return false;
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
  return postWithTimeout(parsed.endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-sentry-envelope" },
    body: envelope,
  });
}

export type SentryCronStatus = "in_progress" | "ok" | "error";
export type SentryCronCheckIn = {
  checkInId: string;
  durationSeconds?: number;
};

/**
 * Best-effort Sentry Crons check-in over the documented HTTP endpoint. The
 * check-in upserts the monitor declaratively: six-hour interval, 30-minute
 * grace period, 10-minute maximum runtime, and one-shot failure/recovery
 * thresholds. Disabled unless SENTRY_CRON_SLUG is set.
 */
export async function reportCronCheckIn(
  status: SentryCronStatus,
  checkIn: SentryCronCheckIn,
): Promise<boolean> {
  const configuredDsn = env.SENTRY_DSN;
  const parsed = parsedDsnOrLog(configuredDsn);
  if (!parsed) return false;

  const configuredSlug = env.SENTRY_CRON_SLUG;
  const slug = parseCronSlug(configuredSlug);
  if (!slug) {
    if (configuredSlug) {
      console.error(
        "SENTRY_CRON_SLUG is set but is not a valid lowercase Sentry monitor slug; cron check-ins are disabled",
      );
    }
    return false;
  }
  if (!CHECK_IN_ID.test(checkIn.checkInId)) {
    console.error("Sentry cron check-in id is not a 32-character hex id; check-in dropped");
    return false;
  }

  const configuredEnvironment = env.SENTRY_ENVIRONMENT ?? "production";
  const environment = CRON_ENVIRONMENT.test(configuredEnvironment)
    ? configuredEnvironment
    : "production";
  const endpoint = `${parsed.origin}/api/${parsed.project}/cron/${slug}/${parsed.key}/`;
  const body: Record<string, unknown> = {
    check_in_id: checkIn.checkInId,
    status,
    environment,
  };
  // Upsert the declarative config on terminal check-ins too. The ingestion
  // pipeline processes the two HTTP requests independently; if a fast job's
  // completion arrives before its initial upsert is visible, this makes the
  // closing check-in self-sufficient instead of leaving that execution open.
  body.monitor_config = {
    schedule: { type: "interval", value: 6, unit: "hour" },
    checkin_margin: 30,
    max_runtime: 10,
    failure_issue_threshold: 1,
    recovery_threshold: 1,
  };
  if (
    checkIn.durationSeconds !== undefined &&
    Number.isFinite(checkIn.durationSeconds) &&
    checkIn.durationSeconds >= 0
  ) {
    body.duration = Math.round(checkIn.durationSeconds * 1000) / 1000;
  }
  const accepted = await postWithTimeout(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!accepted) {
    console.error(`Sentry cron ${status} check-in was not accepted`);
  }
  return accepted;
}

/**
 * Internal: close a cron invocation that was throttled because a visitor or
 * prior cron had just checked the portal. The scheduler still ran, so Sentry
 * should see a short successful execution rather than a missed job.
 */
export const completeSkippedCron = internalAction({
  args: { checkInId: v.string() },
  returns: v.boolean(),
  handler: async (_ctx, { checkInId }) => {
    await reportCronCheckIn("in_progress", { checkInId });
    return reportCronCheckIn("ok", { checkInId, durationSeconds: 0 });
  },
});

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
