import { z } from "zod";

import { diffReports } from "../../audit/diff.js";
import { parseAuditReport } from "../../audit/read-report.js";

const inputSchema = z.object({
  before_json: z.string(),
  after_json: z.string(),
});

type CompareRunsInput = z.infer<typeof inputSchema>;

const compareRunsTool = {
  name: "compare_runs",
  description:
    "Compare two audit runs. Accepts two serialized AuditReport JSON strings and returns a RunDiff showing regressions, improvements, and score changes.",
  inputSchema,
  handler: (input: CompareRunsInput): string => {
    const before = parseAuditReport(input.before_json, "before_json");
    const after = parseAuditReport(input.after_json, "after_json");
    const diff = diffReports(before, after);
    return JSON.stringify(diff);
  },
};

export { compareRunsTool };
