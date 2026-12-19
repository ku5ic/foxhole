import { CATEGORY_LABELS, findingLine } from "./labels.js";
import { wasRequested } from "./requested.js";
import { escapeXml } from "./xml.js";
import { severitySchema } from "../types/schema.js";
import type { AuditReport, CategorySummary, Finding, PageResult } from "../types/index.js";

// One test case per page and requested check: findings fail it, an errored check errors it, and
// a check skipped on that page is skipped.
type Outcome = "passed" | "failure" | "error" | "skipped";

interface TestCase {
  label: string;
  outcome: Outcome;
  detail: string;
}

interface Counts {
  tests: number;
  failures: number;
  errors: number;
  skipped: number;
}

function describeFinding(finding: Finding): string {
  const selector = finding.selector === null ? "" : ` (${finding.selector})`;
  return `[${finding.severity}] ${finding.rule_id}: ${findingLine(finding)}${selector}`;
}

function summarizeFindings(findings: Finding[]): string {
  const noun = findings.length === 1 ? "finding" : "findings";
  const bySeverity = severitySchema.options.map(
    (severity) =>
      `${String(findings.filter((finding) => finding.severity === severity).length)} ${severity}`,
  );
  return `${String(findings.length)} ${noun}: ${bySeverity.join(", ")}`;
}

function toTestCase(category: CategorySummary, findings: Finding[]): TestCase {
  const label = CATEGORY_LABELS[category.category];
  if (category.status === "errored") {
    return { label, outcome: "error", detail: category.error?.message ?? "check errored" };
  }
  if (category.status === "skipped") {
    return { label, outcome: "skipped", detail: category.error?.message ?? "" };
  }
  return findings.length === 0
    ? { label, outcome: "passed", detail: "" }
    : { label, outcome: "failure", detail: summarizeFindings(findings) };
}

interface PageTestCase {
  testCase: TestCase;
  findings: Finding[];
}

function pageTestCases(page: PageResult): PageTestCase[] {
  const requested = page.categories.filter((category) => wasRequested(category));
  return requested.map((category) => {
    const findings = page.findings.filter((finding) => finding.category === category.category);
    return { testCase: toTestCase(category, findings), findings };
  });
}

function countOutcomes(outcomes: Outcome[]): Counts {
  const count = (outcome: Outcome): number => outcomes.filter((each) => each === outcome).length;
  return {
    tests: outcomes.length,
    failures: count("failure"),
    errors: count("error"),
    skipped: count("skipped"),
  };
}

function countAttributes(counts: Counts): string {
  return `tests="${String(counts.tests)}" failures="${String(counts.failures)}" errors="${String(counts.errors)}" skipped="${String(counts.skipped)}"`;
}

function seconds(ms: number): string {
  return String(ms / 1000);
}

function testCaseBody(testCase: TestCase, findings: Finding[]): string | null {
  const detail = escapeXml(testCase.detail);
  switch (testCase.outcome) {
    case "passed": {
      return null;
    }
    case "error": {
      return `<error message="${detail}" type="errored"/>`;
    }
    case "skipped": {
      return `<skipped message="${detail}"/>`;
    }
    case "failure": {
      const body = escapeXml(findings.map((finding) => describeFinding(finding)).join("\n"));
      return `<failure message="${detail}" type="findings">${body}</failure>`;
    }
  }
}

function renderTestCase(url: string, testCase: TestCase, findings: Finding[]): string[] {
  const open = `    <testcase classname="${escapeXml(url)}" name="${escapeXml(testCase.label)}" time="0"`;
  const body = testCaseBody(testCase, findings);
  return body === null ? [`${open}/>`] : [`${open}>`, `      ${body}`, "    </testcase>"];
}

function renderTestSuite(page: PageResult, cases: PageTestCase[]): string[] {
  const counts = countOutcomes(cases.map(({ testCase }) => testCase.outcome));
  return [
    `  <testsuite name="${escapeXml(page.url)}" ${countAttributes(counts)} timestamp="${escapeXml(page.audited_at)}" time="${seconds(page.duration_ms)}">`,
    ...cases.flatMap(({ testCase, findings }) => renderTestCase(page.url, testCase, findings)),
    "  </testsuite>",
  ];
}

function renderJunitReport(report: AuditReport): string {
  const suites = report.pages.map((page) => ({ page, cases: pageTestCases(page) }));
  const outcomes = suites.flatMap(({ cases }) => cases.map(({ testCase }) => testCase.outcome));
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="foxhole" ${countAttributes(countOutcomes(outcomes))} time="${seconds(report.meta.duration_ms)}">`,
    ...suites.flatMap(({ page, cases }) => renderTestSuite(page, cases)),
    "</testsuites>",
    "",
  ].join("\n");
}

export { renderJunitReport };
