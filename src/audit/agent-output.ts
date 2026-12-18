import { stripVTControlCharacters } from "node:util";

import type { AuditReport, Finding, Fix, RunDiff } from "../types/index.js";

// Finding text comes from the audited page, so a hostile page could flood an agent's context.
// These caps bound what an MCP tool returns; the CLI report keeps everything.
const MAX_LIST_LENGTH = 50;
const MAX_TEXT_LENGTH = 300;

function truncate(text: string): string {
  return text.length <= MAX_TEXT_LENGTH ? text : `${text.slice(0, MAX_TEXT_LENGTH - 3)}...`;
}

// Error text can carry terminal colour codes, which mean nothing to an agent.
function boundMessage(text: string): string {
  return truncate(stripVTControlCharacters(text));
}

function truncateNullable(text: string | null): string | null {
  return text === null ? null : truncate(text);
}

// Every string a page can shape is cut, impact and wcag included: axe runs in the page's own
// window, so a page that replaces it writes these too.
function boundFinding(finding: Finding): Finding {
  return {
    ...finding,
    title: truncate(finding.title),
    description: truncate(finding.description),
    recommendation: truncate(finding.recommendation),
    selector: truncateNullable(finding.selector),
    url: truncate(finding.url),
    source:
      finding.source === null
        ? null
        : {
            ...finding.source,
            file: truncate(finding.source.file),
            snippet: truncateNullable(finding.source.snippet),
          },
    impact: truncateNullable(finding.impact),
    wcag: truncateNullable(finding.wcag),
    detail: truncateNullable(finding.detail),
  };
}

function boundFindings(findings: Finding[]): Finding[] {
  return findings.slice(0, MAX_LIST_LENGTH).map((finding) => boundFinding(finding));
}

// A fix for a rule the catalog lacks takes its title and recommendation from a finding, and
// one rule failing on thousands of nodes gives it thousands of finding IDs.
function boundFixes(fixes: Fix[]): Fix[] {
  return fixes.slice(0, MAX_LIST_LENGTH).map((fix) => ({
    ...fix,
    finding_ids: fix.finding_ids.slice(0, MAX_LIST_LENGTH),
    title: truncate(fix.title),
    description: truncate(fix.description),
    recommendation: truncate(fix.recommendation),
    pages_affected: fix.pages_affected.slice(0, MAX_LIST_LENGTH),
  }));
}

function omittedCount(lists: unknown[][]): number {
  return lists.reduce((sum, list) => sum + Math.max(0, list.length - MAX_LIST_LENGTH), 0);
}

// Runner error messages can carry page text, such as a navigation error quoting the response.
function boundError(error: { message: string } | null): { message: string } | null {
  return error === null ? null : { message: truncate(error.message) };
}

function boundReportForAgent(report: AuditReport): AuditReport {
  const omitted = omittedCount(report.pages.map((page) => page.findings));
  const omittedFixes = omittedCount([report.prioritized_fixes]);
  const notes = [
    omitted === 0
      ? ""
      : ` Each page lists its first ${String(MAX_LIST_LENGTH)} findings; ${String(omitted)} more are in the full report.`,
    omittedFixes === 0
      ? ""
      : ` The fix list shows its first ${String(MAX_LIST_LENGTH)} fixes; ${String(omittedFixes)} more are in the full report.`,
  ];
  return {
    ...report,
    summary: truncate(report.summary) + notes.join(""),
    pages: report.pages.map((page) => ({
      ...page,
      error: boundError(page.error),
      categories: page.categories.map((category) => ({
        ...category,
        error: boundError(category.error),
      })),
      findings: boundFindings(page.findings),
    })),
    prioritized_fixes: boundFixes(report.prioritized_fixes),
  };
}

function boundDiffForAgent(diff: RunDiff): RunDiff {
  const omitted = omittedCount([diff.regressions, diff.improvements, diff.unchanged]);
  return {
    ...diff,
    summary:
      omitted === 0
        ? diff.summary
        : `${diff.summary} Each list shows its first ${String(MAX_LIST_LENGTH)} findings; ${String(omitted)} more are in the full reports.`,
    regressions: boundFindings(diff.regressions),
    improvements: boundFindings(diff.improvements),
    unchanged: boundFindings(diff.unchanged),
  };
}

export { boundDiffForAgent, boundFixes, boundMessage, boundReportForAgent };
