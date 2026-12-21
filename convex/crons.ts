import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Re-read the Chicago portal every 6 hours; the 5-minute global throttle in
// the shared starter keeps this from ever racing a visitor's Check now.
crons.interval("Chicago portal", { hours: 6 }, internal.watch.tick, {});

export default crons;
