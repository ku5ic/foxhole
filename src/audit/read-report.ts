import fs from "node:fs/promises";

import { ConfigError } from "../errors.js";
import { parseJsonWithSchema } from "../parse-json.js";
import { auditReportSchema } from "../types/schema.js";
import type { AuditReport } from "../types/index.js";

async function readAuditReport(filePath: string): Promise<AuditReport> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (cause) {
    throw new ConfigError(`Audit file not found: ${filePath}`, cause);
  }

  return parseJsonWithSchema(raw, auditReportSchema, {
    notJson: `Failed to parse audit file: ${filePath}`,
    invalid: (issues) => `Invalid audit report at ${filePath}: ${issues}`,
  });
}

export { readAuditReport };
