import { z } from "zod";

import { buildAuditReport } from "../audit/index.js";
import { MAX_PERF_RUNS } from "../config/defaults.js";
import type { ResolvedMcpAudit } from "../config/resolve-mcp-options.js";
import { checkCategorySchema } from "../types/schema.js";
import type { AuditReport, CheckCategory } from "../types/index.js";
import type { ToolContext } from "./tool.js";

// Inputs the audit tools share, each described for the agent choosing its arguments.
const auditTargetInput = {
  url: z.url().optional().describe("One page to audit. Mutually exclusive with urls."),
  urls: z
    .array(z.string())
    .min(1)
    .optional()
    .describe("Pages to audit, as absolute URLs. Mutually exclusive with url."),
  config: z
    .string()
    .optional()
    .describe("Path to a foxhole.config.json inside the server's working directory."),
};

const perfRunsInput = z
  .number()
  .int()
  .min(1)
  .max(MAX_PERF_RUNS)
  .optional()
  .describe(`Lighthouse runs per page, 1 to ${String(MAX_PERF_RUNS)}; the median run is reported.`);

const checksInput = z
  .array(checkCategorySchema)
  .min(1)
  .optional()
  .describe("Checks to run. Defaults to the config's checks, else all four.");

const thresholdInput = z
  .number()
  .min(0)
  .max(100)
  .optional()
  .describe("Score below which the report is marked as not passed.");

// Runs an MCP audit with its resolved options; progress goes back to the calling agent.
function runMcpAudit(
  resolved: ResolvedMcpAudit,
  checks: CheckCategory[],
  context: ToolContext,
): Promise<AuditReport> {
  return buildAuditReport({
    urls: resolved.urls,
    checks,
    quiet: true,
    threshold: resolved.threshold,
    throttling: resolved.throttling,
    inputMode: resolved.inputMode,
    concurrency: resolved.concurrency,
    perfRuns: resolved.perfRuns,
    sourceMaps: "auto",
    sandbox: resolved.sandbox,
    blockPrivateNetwork: resolved.blockPrivateNetwork,
    excludeFramework: resolved.excludeFramework,
    onPageAudited: context.reportProgress,
  });
}

export { auditTargetInput, checksInput, perfRunsInput, runMcpAudit, thresholdInput };
