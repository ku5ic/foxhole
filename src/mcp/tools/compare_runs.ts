import { z } from "zod";

import { diffReports } from "../../audit/diff.js";
import { parseAuditReport } from "../../audit/read-report.js";
import { runDiffSchema } from "../../types/schema.js";
import { REPORT_ANNOTATIONS } from "../tool.js";
import type { McpTool } from "../tool.js";
import type { RunDiff } from "../../types/index.js";

const inputSchema = z.object({
  before_json: z.string().describe("The baseline run, a serialized AuditReport."),
  after_json: z
    .string()
    .describe("The run to compare against the baseline, a serialized AuditReport."),
});

const compareRunsTool = {
  name: "compare_runs",
  description:
    "Compare two audit runs. Accepts two serialized AuditReport JSON strings and returns a RunDiff showing regressions, improvements, and score changes.",
  inputSchema,
  outputSchema: runDiffSchema,
  annotations: REPORT_ANNOTATIONS,
  handler: (input: z.infer<typeof inputSchema>): RunDiff => {
    const before = parseAuditReport(input.before_json, "before_json");
    const after = parseAuditReport(input.after_json, "after_json");
    return diffReports(before, after);
  },
} satisfies McpTool<typeof inputSchema, typeof runDiffSchema>;

export { compareRunsTool };
