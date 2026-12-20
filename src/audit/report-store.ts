import { randomUUID } from "node:crypto";

import { resolvePathInsideCwd } from "../config/cwd-path.js";
import { ConfigError } from "../errors.js";
import { readAuditReport } from "./read-report.js";
import type { AuditReport } from "../types/index.js";

// Reports an MCP server's audits produced, so follow-up tools can name one by id instead of
// echoing it back. Bounded, since the server runs for as long as its agent session.
const MAX_CACHED_REPORTS = 20;
const cachedReports = new Map<string, AuditReport>();

function cacheReport(report: AuditReport): string {
  const reportId = randomUUID();
  cachedReports.set(reportId, report);
  if (cachedReports.size > MAX_CACHED_REPORTS) {
    const [oldest] = cachedReports.keys();
    if (oldest !== undefined) cachedReports.delete(oldest);
  }
  return reportId;
}

interface ReportReference {
  report_id?: string | undefined;
  report_path?: string | undefined;
}

// Exactly one of an audit's report_id or a report file inside the working directory.
async function loadReport(reference: ReportReference, label: string): Promise<AuditReport> {
  const { report_id: reportId, report_path: reportPath } = reference;
  if ((reportId === undefined) === (reportPath === undefined)) {
    throw new ConfigError(`${label}: pass exactly one of report_id or report_path`);
  }
  if (reportPath !== undefined) {
    return readAuditReport(await resolvePathInsideCwd(reportPath, `${label} report_path`));
  }
  const report = cachedReports.get(reportId ?? "");
  if (report === undefined) {
    throw new ConfigError(
      `${label}: unknown report_id; it may have been evicted, so rerun the audit or pass report_path`,
    );
  }
  return report;
}

export { cacheReport, loadReport };
