import { readJsonFile } from "../parse-json.js";
import { auditReportSchema } from "../types/schema.js";
import type { AuditReport } from "../types/index.js";

async function readAuditReport(filePath: string): Promise<AuditReport> {
  return readJsonFile(filePath, auditReportSchema, {
    notFound: `Audit file not found: ${filePath}`,
    notJson: `Failed to parse audit file: ${filePath}`,
    invalid: (issues) => `Invalid audit report at ${filePath}: ${issues}`,
  });
}

export { readAuditReport };
