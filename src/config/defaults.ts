import type { CheckCategory } from "../types/index.js";
import type { ThrottlingPreset } from "../types/index.js";

const DEFAULT_CHECKS: CheckCategory[] = ["perf", "a11y", "semantic", "bundle"];
const DEFAULT_OUTPUT = "markdown";
const DEFAULT_THROTTLING: ThrottlingPreset = "none";
const DEFAULT_CONCURRENCY = 1;
const DEFAULT_PERF_RUNS = 1;
// Each run is a full Lighthouse pass; the cap stops an agent asking for hundreds over MCP.
const MAX_PERF_RUNS = 10;
// Playwright's own default for navigation and waits.
const DEFAULT_WAIT_TIMEOUT_MS = 30_000;

export {
  DEFAULT_CHECKS,
  DEFAULT_CONCURRENCY,
  DEFAULT_OUTPUT,
  DEFAULT_PERF_RUNS,
  DEFAULT_THROTTLING,
  DEFAULT_WAIT_TIMEOUT_MS,
  MAX_PERF_RUNS,
};
