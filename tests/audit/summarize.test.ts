import { describe, it, expect } from "vitest";

import { summarizeReport } from "../../src/audit/summarize.js";
import type { PageResult } from "../../src/types/index.js";
import { makeFinding, makePageResult } from "../helpers/reports.js";

describe("summarizeReport", () => {
  it("mentions page count and score", () => {
    const summary = summarizeReport([makePageResult({ findings: [] })], 100, true);
    expect(summary).toContain("1 page");
    expect(summary).toContain("100 out of 100");
  });

  it("says 'No issues were found' when there are no findings", () => {
    const summary = summarizeReport([makePageResult({ findings: [] })], 100, true);
    expect(summary).toContain("No issues were found");
  });

  it("includes finding counts when findings exist", () => {
    const findings = [
      makeFinding({ id: "f1", severity: "critical" }),
      makeFinding({ id: "f2", severity: "major" }),
      makeFinding({ id: "f3", severity: "minor" }),
    ];
    const summary = summarizeReport([makePageResult({ findings })], 70, false);
    expect(summary).toContain("3 issues");
    expect(summary).toContain("1 critical");
    expect(summary).toContain("1 major");
    expect(summary).toContain("1 minor");
  });

  it("counts the findings a baseline accepted", () => {
    const findings = [
      makeFinding({ id: "f1", accepted: true }),
      makeFinding({ id: "f2", accepted: true }),
      makeFinding({ id: "f3" }),
    ];
    const summary = summarizeReport([makePageResult({ findings })], 98, true);
    expect(summary).toContain("Found 3 issues");
    expect(summary).toContain("The baseline accepted 2 of them, which the score leaves out.");
  });

  it("asks for no immediate attention to a critical finding the baseline accepted", () => {
    const findings = [makeFinding({ severity: "critical", accepted: true })];
    const summary = summarizeReport([makePageResult({ findings })], 100, true);
    expect(summary).not.toContain("immediate attention");
    expect(summary).toContain("passes the configured threshold");
  });

  it("includes critical-issue sentence when criticals exist", () => {
    const findings = [makeFinding({ id: "f1", severity: "critical" })];
    const summary = summarizeReport([makePageResult({ findings })], 78, false);
    expect(summary).toContain("1 critical");
    expect(summary).toContain("immediate attention");
  });

  it("says 'passes the configured threshold' when passed=true and no criticals", () => {
    const findings = [makeFinding({ id: "f1", severity: "minor" })];
    const summary = summarizeReport([makePageResult({ findings })], 90, true);
    expect(summary).toContain("passes the configured threshold");
  });

  it("omits the threshold sentence when passed=false and no criticals", () => {
    const findings = [makeFinding({ id: "f1", severity: "major" })];
    const summary = summarizeReport([makePageResult({ findings })], 70, false);
    expect(summary).not.toContain("passes the configured threshold");
    expect(summary).not.toContain("immediate attention");
  });

  it("omits the threshold sentence when passed=false due to score (not criticals)", () => {
    // Majors only, score below threshold -- the old model would have lied here.
    const findings = [
      makeFinding({ id: "f1", severity: "major" }),
      makeFinding({ id: "f2", severity: "major" }),
    ];
    const summary = summarizeReport([makePageResult({ findings })], 82, false);
    expect(summary).not.toContain("passes the configured threshold");
  });

  it("appends exclusion note when excludeFramework is true", () => {
    const summary = summarizeReport([makePageResult({ findings: [] })], 100, true, true);
    expect(summary).toContain(
      "Framework findings were excluded from scoring (--exclude-framework)",
    );
  });

  it("omits exclusion note when excludeFramework is false", () => {
    const summary = summarizeReport([makePageResult({ findings: [] })], 100, true, false);
    expect(summary).not.toContain("--exclude-framework");
  });

  it("omits exclusion note when excludeFramework is omitted (default)", () => {
    const summary = summarizeReport([makePageResult({ findings: [] })], 100, true);
    expect(summary).not.toContain("--exclude-framework");
  });

  it("includes an error count when categories errored", () => {
    const page: PageResult = {
      ...makePageResult({ findings: [] }),
      categories: [
        {
          category: "a11y",
          status: "errored",
          error: { message: "axe crashed" },
          score: 0,
          findings_count: 0,
          critical_count: 0,
          major_count: 0,
          minor_count: 0,
        },
      ],
    };
    const summary = summarizeReport([page], 100, true);
    expect(summary).toContain("1 check runner error");
  });
});
