import { z } from "zod";

import { buildAuditReport } from "../audit/index.js";
import { cacheReport } from "../audit/report-store.js";
import { MAX_PERF_RUNS } from "../config/defaults.js";
import { boundReportForAgent } from "../audit/agent-output.js";
import { resolveMcpAuditOptions } from "../config/resolve-mcp-options.js";
import type { McpAuditInput, ResolvedMcpAudit } from "../config/resolve-mcp-options.js";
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
    .describe("Path to the foxhole.config.json in the server's working directory; no other file."),
  build: z
    .string()
    .optional()
    .describe(
      "A static build directory inside the server's working directory to serve; urls are then paths in it, such as /index.html.",
    ),
};

// Names the report in the server's cache for get_prioritized_fixes, compare_runs and
// generate_report.
const reportIdOutput = z
  .string()
  .describe("Handle for this report in follow-up tools; the server keeps its last 20 reports.");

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

// Runs an MCP audit with its resolved options, progress going back to the calling agent, and
// caches the report for follow-up tools.
async function runMcpAudit(
  resolved: ResolvedMcpAudit,
  checks: CheckCategory[],
  context: ToolContext,
): Promise<{ report: AuditReport; reportId: string }> {
  const report = await buildAuditReport({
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
    build: resolved.build,
    headers: resolved.headers,
    storageState: resolved.storageState,
    waitFor: resolved.waitFor,
    waitTimeout: resolved.waitTimeout,
    actions: resolved.actions,
    onPageAudited: context.reportProgress,
  });
  return { report, reportId: cacheReport(report) };
}

// One check's audit for the single-check tools: the report's handle and each page bounded for
// the agent, cut down to the fields pageSchema names (a stripping schema, so the rest drop).
async function auditPagesForAgent<TPage extends z.ZodObject>(
  input: McpAuditInput,
  check: CheckCategory,
  context: ToolContext,
  pageSchema: TPage,
): Promise<{ report_id: string; pages: z.infer<TPage>[] }> {
  const resolved = await resolveMcpAuditOptions(input, [check]);
  const { report, reportId } = await runMcpAudit(resolved, [check], context);
  const pages = z.array(pageSchema).parse(boundReportForAgent(report).pages);
  return { report_id: reportId, pages };
}

// How follow-up tools name a report: an audit's report_id, or a report file.
const reportIdInput = z
  .string()
  .optional()
  .describe("report_id an audit tool returned. Pass this or report_path.");
const reportPathInput = z
  .string()
  .optional()
  .describe(
    "Path to a JSON AuditReport inside the server's working directory, such as one written by foxhole run --out. Pass this or report_id.",
  );

export {
  auditPagesForAgent,
  auditTargetInput,
  reportIdInput,
  reportPathInput,
  checksInput,
  perfRunsInput,
  reportIdOutput,
  runMcpAudit,
  thresholdInput,
};
