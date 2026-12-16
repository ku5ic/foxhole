import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { boundReportForAgent } from "../../src/audit/agent-output.js";
import { auditReportSchema } from "../../src/types/schema.js";
import type { AuditReport } from "../../src/types/index.js";

function loadReport(): AuditReport {
  const raw = readFileSync(
    path.resolve(import.meta.dirname, "../fixtures/sample-report.json"),
    "utf8",
  );
  return auditReportSchema.parse(JSON.parse(raw));
}

function withFindings(count: number, title = "A finding"): AuditReport {
  const report = loadReport();
  const [page] = report.pages;
  const [template] = page?.findings ?? [];
  if (!page || !template) throw new Error("fixture has no finding to copy");
  page.findings = Array.from({ length: count }, (_, index) => ({
    ...template,
    id: `finding-${String(index)}`,
    title,
  }));
  return report;
}

describe("boundReportForAgent", () => {
  it("keeps at most 50 findings per page and says how many it left out", () => {
    const bounded = boundReportForAgent(withFindings(60));

    expect(bounded.pages[0]?.findings).toHaveLength(50);
    expect(bounded.summary).toContain("10 more");
  });

  it("leaves a report under the cap unchanged", () => {
    const report = withFindings(3);

    expect(boundReportForAgent(report)).toEqual(report);
  });

  it("truncates long finding text", () => {
    const bounded = boundReportForAgent(withFindings(1, "x".repeat(1000)));
    const title = bounded.pages[0]?.findings[0]?.title ?? "";

    expect(title.length).toBeLessThanOrEqual(300);
    expect(title.endsWith("...")).toBe(true);
  });
});
