import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

interface ToolContext {
  // Tells the caller how many of the pages are audited; does nothing when it asked for no progress.
  reportProgress: (done: number, total: number, message: string) => void;
}

interface McpTool<TInput extends z.ZodObject, TOutput extends z.ZodObject> {
  name: string;
  description: string;
  inputSchema: TInput;
  outputSchema: TOutput;
  annotations: ToolAnnotations;
  handler: (
    input: z.infer<TInput>,
    context: ToolContext,
  ) => z.infer<TOutput> | Promise<z.infer<TOutput>>;
}

// Audits change nothing but load the pages they are given, which can be anywhere.
const AUDIT_ANNOTATIONS: ToolAnnotations = { readOnlyHint: true, openWorldHint: true };
// Report tools only transform the report they are handed.
const REPORT_ANNOTATIONS: ToolAnnotations = { readOnlyHint: true, openWorldHint: false };

export { AUDIT_ANNOTATIONS, REPORT_ANNOTATIONS };
export type { McpTool, ToolContext };
