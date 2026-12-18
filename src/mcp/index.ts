import type { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";

import { boundMessage } from "../audit/agent-output.js";
import { formatErrorChain } from "../errors.js";

import { readFoxholeVersion } from "../version.js";
import { runFullAuditTool } from "./tools/run_full_audit.js";
import { runAccessibilityAuditTool } from "./tools/run_accessibility_audit.js";
import { runPerformanceAuditTool } from "./tools/run_performance_audit.js";
import { prioritizedFixesTool } from "./tools/get_prioritized_fixes.js";
import { compareRunsTool } from "./tools/compare_runs.js";
import { generateReportTool } from "./tools/generate_report.js";
import type { McpTool, ToolContext } from "./tool.js";

// A cause can quote the content of a file the agent pointed at, so only the top message goes back.
function errorResult(error: unknown): {
  isError: true;
  content: [{ type: "text"; text: string }];
} {
  const message = error instanceof Error ? boundMessage(error.message) : "Unexpected error";
  return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: message }) }] };
}

// A lost progress notification leaves the audit itself unaffected, so it is only logged.
async function sendProgress(
  extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
  progress: number,
  total: number,
  message: string,
): Promise<void> {
  const progressToken = extra._meta?.progressToken;
  if (progressToken === undefined) return;
  try {
    await extra.sendNotification({
      method: "notifications/progress",
      params: { progressToken, progress, total, message },
    });
  } catch (error) {
    process.stderr.write(`[foxhole] progress notification failed: ${formatErrorChain(error)}\n`);
  }
}

// The SDK callback receives ShapeOutput<shape>, which is structurally equivalent to
// z.infer<TInput> at runtime; the cast bridges the two separate inference paths.
function registerMcpTool<TInput extends z.ZodObject, TOutput extends z.ZodObject>(
  server: McpServer,
  tool: McpTool<TInput, TOutput>,
): void {
  server.registerTool(
    tool.name,
    {
      description: tool.description,
      inputSchema: tool.inputSchema.shape,
      outputSchema: tool.outputSchema.shape,
      annotations: tool.annotations,
    },
    async (params, extra) => {
      const context: ToolContext = {
        reportProgress: (done, total, message) => {
          void sendProgress(extra, done, total, message);
        },
      };
      try {
        // The SDK checked params against the shape; parsing again gives the handler its type.
        const output: Record<string, unknown> = await tool.handler(
          tool.inputSchema.parse(params),
          context,
        );
        return {
          content: [{ type: "text", text: JSON.stringify(output) }],
          structuredContent: output,
        };
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}

function createMcpServer(): McpServer {
  const server = new McpServer({
    name: "foxhole",
    version: readFoxholeVersion(),
  });

  registerMcpTool(server, runFullAuditTool);
  registerMcpTool(server, runAccessibilityAuditTool);
  registerMcpTool(server, runPerformanceAuditTool);
  registerMcpTool(server, prioritizedFixesTool);
  registerMcpTool(server, compareRunsTool);
  registerMcpTool(server, generateReportTool);

  return server;
}

async function startMcpServer(): Promise<void> {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export { createMcpServer, startMcpServer, errorResult };
