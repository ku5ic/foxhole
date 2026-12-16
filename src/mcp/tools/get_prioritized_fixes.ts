import { z } from "zod";

import { prioritizeFindings } from "../../audit/prioritize.js";
import { parseAuditReport } from "../../audit/read-report.js";
import { fixSchema } from "../../types/schema.js";
import { REPORT_ANNOTATIONS } from "../tool.js";
import type { McpTool } from "../tool.js";

const inputSchema = z.object({
  report_json: z.string().describe("A serialized AuditReport, as run_full_audit returns it."),
});

const outputSchema = z.object({ fixes: z.array(fixSchema) });

const prioritizedFixesTool = {
  name: "get_prioritized_fixes",
  description:
    "Accept a serialized AuditReport JSON string, extract all findings, and return a prioritized list of fixes ranked by severity and impact.",
  inputSchema,
  outputSchema,
  annotations: REPORT_ANNOTATIONS,
  handler: (input: z.infer<typeof inputSchema>): z.infer<typeof outputSchema> => {
    const report = parseAuditReport(input.report_json, "report_json");
    return { fixes: prioritizeFindings(report.pages.flatMap((p) => p.findings)) };
  },
} satisfies McpTool<typeof inputSchema, typeof outputSchema>;

export { prioritizedFixesTool };
