import { z } from "zod";

import { boundReportForAgent } from "../../audit/agent-output.js";
import { loadReport } from "../../audit/report-store.js";
import { renderReport } from "../../report/index.js";
import { outputFormatSchema } from "../../types/schema.js";
import { reportIdInput, reportPathInput } from "../audit-tool.js";
import { REPORT_ANNOTATIONS } from "../tool.js";
import type { McpTool } from "../tool.js";

const inputSchema = z.object({
  report_id: reportIdInput,
  report_path: reportPathInput,
  format: outputFormatSchema
    .optional()
    .default("markdown")
    .describe("Output format of the rendered report."),
});

const outputSchema = z.object({ report: z.string() });

const generateReportTool = {
  name: "generate_report",
  description:
    "Render an audit report, named by report_id or report_path, as Markdown, JSON, SARIF, or JUnit XML.",
  inputSchema,
  outputSchema,
  annotations: REPORT_ANNOTATIONS,
  handler: async (input: z.infer<typeof inputSchema>): Promise<z.infer<typeof outputSchema>> => {
    const report = await loadReport(input, "report");
    return {
      report: renderReport(boundReportForAgent(report), input.format),
    };
  },
} satisfies McpTool<typeof inputSchema, typeof outputSchema>;

export { generateReportTool };
