import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { boundReportForAgent } from "../../src/audit/agent-output.js";
import { auditReportSchema } from "../../src/types/schema.js";
import type { AuditReport } from "../../src/types/index.js";
import { makeFix } from "../helpers/reports.js";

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

describe("boundReportForAgent fixes", () => {
  it("keeps at most 50 fixes, truncates their text, and says how many it left out", () => {
    const report = withFindings(1);
    report.prioritized_fixes = Array.from({ length: 60 }, (_, index) =>
      makeFix({ rank: index + 1, title: "x".repeat(1000), recommendation: "y".repeat(1000) }),
    );

    const bounded = boundReportForAgent(report);

    expect(bounded.prioritized_fixes).toHaveLength(50);
    expect(bounded.prioritized_fixes[0]?.title.length).toBeLessThanOrEqual(300);
    expect(bounded.prioritized_fixes[0]?.recommendation.length).toBeLessThanOrEqual(300);
    expect(bounded.summary).toContain("10 more");
  });
});

describe("boundReportForAgent page-controlled lists and fields", () => {
  it("caps a fix's finding_ids and pages_affected", () => {
    const report = withFindings(1);
    const many = Array.from({ length: 1000 }, (_, index) => `item-${String(index)}`);
    report.prioritized_fixes = [makeFix({ finding_ids: many, pages_affected: many })];

    const [fix] = boundReportForAgent(report).prioritized_fixes;

    expect(fix?.finding_ids).toHaveLength(50);
    expect(fix?.pages_affected).toHaveLength(50);
  });

  it("truncates a finding's detail", () => {
    const report = withFindings(1);
    const [page] = report.pages;
    if (!page) throw new Error("fixture has no page");
    page.findings = page.findings.map((finding) => ({ ...finding, detail: "d".repeat(1000) }));

    const [finding] = boundReportForAgent(report).pages[0]?.findings ?? [];

    expect(finding?.detail?.length).toBeLessThanOrEqual(300);
  });

  it("truncates a finding's impact and wcag", () => {
    const report = withFindings(1);
    const [page] = report.pages;
    if (!page) throw new Error("fixture has no page");
    page.findings = page.findings.map((finding) => ({
      ...finding,
      impact: "i".repeat(1000),
      wcag: "1".repeat(1000),
    }));

    const [finding] = boundReportForAgent(report).pages[0]?.findings ?? [];

    expect(finding?.impact?.length).toBeLessThanOrEqual(300);
    expect(finding?.wcag?.length).toBeLessThanOrEqual(300);
  });
});

describe("boundReportForAgent error messages", () => {
  it("truncates page and category error messages", () => {
    const report = withFindings(1);
    const [page] = report.pages;
    if (!page) throw new Error("fixture has no page");
    const long = "e".repeat(1000);
    page.error = { message: long };
    page.categories = page.categories.map((category) => ({
      ...category,
      error: { message: long },
    }));

    const bounded = boundReportForAgent(report).pages[0];

    expect(bounded?.error?.message.length).toBeLessThanOrEqual(300);
    const categoryMessageLengths = (bounded?.categories ?? []).map(
      (category) => category.error?.message.length ?? 0,
    );
    expect(Math.max(...categoryMessageLengths)).toBeLessThanOrEqual(300);
  });
});

describe("boundReportForAgent report-file strings", () => {
  it("truncates the summary, fix descriptions, finding urls and source files", () => {
    const long = "s".repeat(10_000);
    const report = withFindings(1);
    report.summary = long;
    report.prioritized_fixes = [makeFix({ description: long })];
    const [page] = report.pages;
    if (!page) throw new Error("fixture has no page");
    page.findings = page.findings.map((finding) => ({
      ...finding,
      url: long,
      source: { file: long, line: 1, column: 1, snippet: null },
    }));

    const bounded = boundReportForAgent(report);
    const finding = bounded.pages[0]?.findings[0];

    expect(bounded.summary.length).toBeLessThanOrEqual(300);
    expect(bounded.prioritized_fixes[0]?.description.length).toBeLessThanOrEqual(300);
    expect(finding?.url.length).toBeLessThanOrEqual(300);
    expect(finding?.source?.file.length).toBeLessThanOrEqual(300);
  });
});
