import { z } from "zod";

import { renderMarkdownReport } from "../../report/markdown.js";
import { parseAuditReport } from "../../audit/read-report.js";

const inputSchema = z.object({
  report_json: z.string(),
  format: z.enum(["json", "markdown"]).optional().default("markdown"),
});

type GenerateReportInput = z.infer<typeof inputSchema>;

const generateReportTool = {
  name: "generate_report",
  description:
    "Generate a human-readable report from a serialized AuditReport JSON string. Supports JSON and Markdown output formats.",
  inputSchema,
  handler: (input: GenerateReportInput): string => {
    const report = parseAuditReport(input.report_json, "report_json");

    return input.format === "json" ? JSON.stringify(report, null, 2) : renderMarkdownReport(report);
  },
};

export { generateReportTool };
