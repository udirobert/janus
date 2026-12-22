import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    // Optional: when unset, source-check failures are not reported anywhere.
    SENTRY_DSN: v.optional(v.string()),
    // Optional: when unset, Sentry Crons check-ins are disabled.
    SENTRY_CRON_SLUG: v.optional(v.string()),
    // Optional: Sentry environment for cron check-ins; production when unset.
    SENTRY_ENVIRONMENT: v.optional(v.string()),
    // Optional: when unset, annotation moderation is disabled entirely.
    JANUS_MODERATION_KEY: v.optional(v.string()),
  },
});

export default app;
