import { z } from "zod";

import { filterFixes, prioritizeFindings } from "../../audit/prioritize.js";
import { loadReport } from "../../audit/report-store.js";
import { checkCategorySchema, fixSchema, severitySchema } from "../../types/schema.js";
import { reportIdInput, reportPathInput } from "../audit-tool.js";
import { REPORT_ANNOTATIONS } from "../tool.js";
import type { McpTool } from "../tool.js";

const inputSchema = z.object({
  report_id: reportIdInput,
  report_path: reportPathInput,
  severity: z
    .array(severitySchema)
    .min(1)
    .optional()
    .describe("Keep only fixes of these severities."),
  category: z
    .array(checkCategorySchema)
    .min(1)
    .optional()
    .describe("Keep only fixes in these check categories."),
  page: z
    .string()
    .optional()
    .describe("Keep only fixes affecting this page URL, matched by path and query."),
  limit: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Return at most this many fixes, highest rank first."),
});

const outputSchema = z.object({
  fixes: z.array(fixSchema),
  matching: z.number().int().describe("How many fixes matched the filters before limit applied."),
});

const prioritizedFixesTool = {
  name: "get_prioritized_fixes",
  description:
    "Return the ranked fix list of an audit report, named by report_id or report_path, narrowed by severity, category, page and limit.",
  inputSchema,
  outputSchema,
  annotations: REPORT_ANNOTATIONS,
  handler: async (input: z.infer<typeof inputSchema>): Promise<z.infer<typeof outputSchema>> => {
    const report = await loadReport(input, "report");
    const fixes = prioritizeFindings(report.pages.flatMap((page) => page.findings));
    const matching = filterFixes(fixes, { ...input, limit: undefined });
    return { fixes: matching.slice(0, input.limit), matching: matching.length };
  },
} satisfies McpTool<typeof inputSchema, typeof outputSchema>;

export { prioritizedFixesTool };
