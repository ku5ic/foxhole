import type { Finding, PageResult, RunnerFinding, RunnerPageResult } from "../types/index.js";

// The candidate is the runner's unverified read of the element's source; it never reaches a report.
function toReportFinding({ source_candidate: _candidate, ...finding }: RunnerFinding): Finding {
  return finding;
}

function withoutSourceCandidates(page: RunnerPageResult): PageResult {
  return { ...page, findings: page.findings.map((finding) => toReportFinding(finding)) };
}

export { withoutSourceCandidates };
