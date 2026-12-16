import { z } from "zod";

import { prioritizeFindings } from "../../audit/prioritize.js";
import { parseAuditReport } from "../../audit/read-report.js";

const inputSchema = z.object({
  report_json: z.string(),
});

type GetPrioritizedFixesInput = z.infer<typeof inputSchema>;

const prioritizedFixesTool = {
  name: "get_prioritized_fixes",
  description:
    "Accept a serialized AuditReport JSON string, extract all findings, and return a prioritized list of fixes ranked by severity and impact.",
  inputSchema,
  handler: (input: GetPrioritizedFixesInput): string => {
    const report = parseAuditReport(input.report_json, "report_json");

    const allFindings = report.pages.flatMap((p) => p.findings);
    const fixes = prioritizeFindings(allFindings);
    return JSON.stringify(fixes);
  },
};

export { prioritizedFixesTool };
