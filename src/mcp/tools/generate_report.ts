import { z } from "zod";

import { loadReport } from "../../audit/report-store.js";
import { renderMarkdownReport } from "../../report/markdown.js";
import { reportIdInput, reportPathInput } from "../audit-tool.js";
import { REPORT_ANNOTATIONS } from "../tool.js";
import type { McpTool } from "../tool.js";

const inputSchema = z.object({
  report_id: reportIdInput,
  report_path: reportPathInput,
  format: z
    .enum(["json", "markdown"])
    .optional()
    .default("markdown")
    .describe("Output format of the rendered report."),
});

const outputSchema = z.object({ report: z.string() });

const generateReportTool = {
  name: "generate_report",
  description: "Render an audit report, named by report_id or report_path, as Markdown or JSON.",
  inputSchema,
  outputSchema,
  annotations: REPORT_ANNOTATIONS,
  handler: async (input: z.infer<typeof inputSchema>): Promise<z.infer<typeof outputSchema>> => {
    const report = await loadReport(input, "report");
    return {
      report:
        input.format === "json" ? JSON.stringify(report, null, 2) : renderMarkdownReport(report),
    };
  },
} satisfies McpTool<typeof inputSchema, typeof outputSchema>;

export { generateReportTool };
