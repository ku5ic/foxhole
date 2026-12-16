import type { AuditReport, Finding } from "../types/index.js";

// Finding text comes from the audited page, so a hostile page could flood an agent's context.
// These caps bound what an MCP tool returns; the CLI report keeps everything.
const MAX_FINDINGS_PER_PAGE = 50;
const MAX_TEXT_LENGTH = 300;

function truncate(text: string): string {
  return text.length <= MAX_TEXT_LENGTH ? text : `${text.slice(0, MAX_TEXT_LENGTH - 3)}...`;
}

function boundFinding(finding: Finding): Finding {
  return {
    ...finding,
    title: truncate(finding.title),
    description: truncate(finding.description),
    recommendation: truncate(finding.recommendation),
    selector: finding.selector === null ? null : truncate(finding.selector),
  };
}

// Runner error messages can carry page text, such as a navigation error quoting the response.
function boundError(error: { message: string } | null): { message: string } | null {
  return error === null ? null : { message: truncate(error.message) };
}

function boundReportForAgent(report: AuditReport): AuditReport {
  const omitted = report.pages.reduce(
    (sum, page) => sum + Math.max(0, page.findings.length - MAX_FINDINGS_PER_PAGE),
    0,
  );
  return {
    ...report,
    summary:
      omitted === 0
        ? report.summary
        : `${report.summary} Each page lists its first ${String(MAX_FINDINGS_PER_PAGE)} findings; ${String(omitted)} more are in the full report.`,
    pages: report.pages.map((page) => ({
      ...page,
      error: boundError(page.error),
      categories: page.categories.map((category) => ({
        ...category,
        error: boundError(category.error),
      })),
      findings: page.findings
        .slice(0, MAX_FINDINGS_PER_PAGE)
        .map((finding) => boundFinding(finding)),
    })),
  };
}

export { boundReportForAgent };
