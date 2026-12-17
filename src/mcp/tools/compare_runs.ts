import { z } from "zod";

import { boundDiffForAgent } from "../../audit/agent-output.js";
import { diffReports } from "../../audit/diff.js";
import { loadReport } from "../../audit/report-store.js";
import { runDiffSchema } from "../../types/schema.js";
import { reportIdInput, reportPathInput } from "../audit-tool.js";
import { REPORT_ANNOTATIONS } from "../tool.js";
import type { McpTool } from "../tool.js";
import type { RunDiff } from "../../types/index.js";

const inputSchema = z.object({
  before_report_id: reportIdInput.describe(
    "report_id of the baseline run. Pass this or before_report_path.",
  ),
  before_report_path: reportPathInput.describe(
    "Path to the baseline AuditReport inside the server's working directory. Pass this or before_report_id.",
  ),
  after_report_id: reportIdInput.describe(
    "report_id of the run to compare. Pass this or after_report_path.",
  ),
  after_report_path: reportPathInput.describe(
    "Path to the AuditReport to compare, inside the server's working directory. Pass this or after_report_id.",
  ),
});

const compareRunsTool = {
  name: "compare_runs",
  description:
    "Compare two audit reports, each named by report_id or report_path, and return a RunDiff showing regressions, improvements, and score changes.",
  inputSchema,
  outputSchema: runDiffSchema,
  annotations: REPORT_ANNOTATIONS,
  handler: async (input: z.infer<typeof inputSchema>): Promise<RunDiff> => {
    const [before, after] = await Promise.all([
      loadReport(
        { report_id: input.before_report_id, report_path: input.before_report_path },
        "before",
      ),
      loadReport(
        { report_id: input.after_report_id, report_path: input.after_report_path },
        "after",
      ),
    ]);
    return boundDiffForAgent(diffReports(before, after));
  },
} satisfies McpTool<typeof inputSchema, typeof runDiffSchema>;

export { compareRunsTool };
