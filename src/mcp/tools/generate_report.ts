import { z } from "zod";

import { parseAuditReport } from "../../audit/read-report.js";
import { renderMarkdownReport } from "../../report/markdown.js";
import { REPORT_ANNOTATIONS } from "../tool.js";
import type { McpTool } from "../tool.js";

const inputSchema = z.object({
  report_json: z.string().describe("A serialized AuditReport, as run_full_audit returns it."),
  format: z
    .enum(["json", "markdown"])
    .optional()
    .default("markdown")
    .describe("Output format of the rendered report."),
});

const outputSchema = z.object({ report: z.string() });

const generateReportTool = {
  name: "generate_report",
  description:
    "Generate a human-readable report from a serialized AuditReport JSON string. Supports JSON and Markdown output formats.",
  inputSchema,
  outputSchema,
  annotations: REPORT_ANNOTATIONS,
  handler: (input: z.infer<typeof inputSchema>): z.infer<typeof outputSchema> => {
    const report = parseAuditReport(input.report_json, "report_json");
    return {
      report:
        input.format === "json" ? JSON.stringify(report, null, 2) : renderMarkdownReport(report),
    };
  },
} satisfies McpTool<typeof inputSchema, typeof outputSchema>;

export { generateReportTool };
