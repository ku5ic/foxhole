import { describe, expect, it, vi } from "vitest";

import { cacheReport } from "../../src/audit/report-store.js";
import { ConfigError, RunnerError } from "../../src/errors.js";
import { compareRunsTool } from "../../src/mcp/tools/compare_runs.js";
import { generateReportTool } from "../../src/mcp/tools/generate_report.js";
import { prioritizedFixesTool } from "../../src/mcp/tools/get_prioritized_fixes.js";
import { runAccessibilityAuditTool } from "../../src/mcp/tools/run_accessibility_audit.js";
import { runFullAuditTool } from "../../src/mcp/tools/run_full_audit.js";
import { z } from "zod";

import { NO_PROGRESS } from "../helpers/mcp.js";
import { makeFinding, makeFix, makePage, makeReport, okCategory } from "../helpers/reports.js";
import type { Finding } from "../../src/types/index.js";

vi.mock("../../src/audit/index.js", () => ({
  buildAuditReport: vi.fn(),
}));

// Bad references reject with ConfigError, which the MCP index turns into an isError result.

// The fields the generate_report tests read from the rendered JSON.
const renderedFindingSchema = z.object({ description: z.string() });
const renderedPageSchema = z.object({ findings: z.array(renderedFindingSchema) });
const renderedPagesSchema = z.object({ pages: z.array(renderedPageSchema) });

describe("report tools refuse a missing or unknown report", () => {
  it.each([
    [
      "get_prioritized_fixes with neither id nor path",
      (): Promise<unknown> => prioritizedFixesTool.handler({}),
    ],
    [
      "get_prioritized_fixes with an unknown id",
      (): Promise<unknown> => prioritizedFixesTool.handler({ report_id: "no-such-report" }),
    ],
    [
      "compare_runs without an after report",
      (): Promise<unknown> => compareRunsTool.handler({ before_report_id: "no-such-report" }),
    ],
    [
      "generate_report with a path outside the working directory",
      (): Promise<unknown> =>
        generateReportTool.handler({ report_path: "../report.json", format: "markdown" }),
    ],
  ])("rejects %s", async (_case, call) => {
    await expect(call()).rejects.toThrow(ConfigError);
  });
});

// Async audit tools: errors from the audit layer must propagate as rejections so
// the MCP server's errorResult wrapper can catch and format them. An unhandled
// throw that escapes the server boundary would silently break the MCP client.

describe("run_full_audit handler: audit-layer errors propagate", () => {
  it("rejects when buildAuditReport throws a RunnerError", async () => {
    const { buildAuditReport } = await import("../../src/audit/index.js");
    vi.mocked(buildAuditReport).mockRejectedValue(new RunnerError("browser failed"));
    await expect(
      runFullAuditTool.handler({ url: "https://example.com" }, NO_PROGRESS),
    ).rejects.toThrow(RunnerError);
  });
});

describe("run_accessibility_audit handler: audit-layer errors propagate", () => {
  it("rejects when buildAuditReport throws a RunnerError", async () => {
    const { buildAuditReport } = await import("../../src/audit/index.js");
    vi.mocked(buildAuditReport).mockRejectedValue(new RunnerError("browser failed"));
    await expect(
      runAccessibilityAuditTool.handler({ url: "https://example.com" }, NO_PROGRESS),
    ).rejects.toThrow(RunnerError);
  });
});

describe("get_prioritized_fixes", () => {
  it("returns the report's fixes up to limit, and counts every match", async () => {
    const report = makeReport([]);
    report.prioritized_fixes = [1, 2, 3].map((rank) => makeFix({ rank }));

    const result = await prioritizedFixesTool.handler({ report_id: cacheReport(report), limit: 1 });

    expect(result.fixes.map((fix) => fix.rank)).toEqual([1]);
    expect(result.matching).toBe(3);
  });
});

describe("generate_report formats", () => {
  const page = makePage([okCategory()], [makeFinding()]);
  const reportId = cacheReport(makeReport([page]));

  it.each([
    ["sarif", '"version": "2.1.0"'],
    ["junit", '<testsuites name="foxhole"'],
  ] as const)("renders %s", async (format, marker) => {
    const { report } = await generateReportTool.handler({ report_id: reportId, format });

    expect(report).toContain(marker);
  });
});

const LONG_TEXT = "x".repeat(1000);

function longFinding(index: number): Finding {
  return makeFinding({ id: `finding-${String(index)}`, description: LONG_TEXT });
}

describe("report tools bound page-derived text like the audit tools", () => {
  const findings = Array.from({ length: 60 }, (_, index) => longFinding(index));
  const fullPage = makePage([okCategory()], findings);
  const emptyPage = makePage([okCategory()]);
  const fullId = cacheReport(makeReport([fullPage]));
  const emptyId = cacheReport(makeReport([emptyPage]));

  it("renders at most 50 findings per page, each text truncated", async () => {
    const { report } = await generateReportTool.handler({ report_id: fullId, format: "json" });
    const rendered = renderedPagesSchema.parse(JSON.parse(report));

    expect(rendered.pages[0]?.findings).toHaveLength(50);
    expect(rendered.pages[0]?.findings[0]?.description).toHaveLength(300);
  });

  it("compares with at most 50 findings per list and says how many it left out", async () => {
    const diff = await compareRunsTool.handler({
      before_report_id: emptyId,
      after_report_id: fullId,
    });

    expect(diff.regressions).toHaveLength(50);
    expect(diff.regressions[0]?.description).toHaveLength(300);
    expect(diff.summary).toContain("10 more");
  });
});
