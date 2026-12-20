import { renderJunitReport } from "./junit.js";
import { renderMarkdownReport } from "./markdown.js";
import { renderSarifReport } from "./sarif.js";
import type { AuditReport, OutputFormat } from "../types/index.js";

const RENDERERS: Record<OutputFormat, (report: AuditReport) => string> = {
  markdown: renderMarkdownReport,
  json: (report) => JSON.stringify(report, null, 2),
  sarif: renderSarifReport,
  junit: renderJunitReport,
};

function renderReport(report: AuditReport, format: OutputFormat): string {
  return RENDERERS[format](report);
}

export { renderReport };
