import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type { ToolContext } from "../../src/mcp/tool.js";

// A tool context for handler tests that ignore progress.
const NO_PROGRESS: ToolContext = { reportProgress: () => undefined };

// Calls a tool through an MCP client and parses the result.
async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
  options?: { timeout: number },
): Promise<CallToolResult> {
  return CallToolResultSchema.parse(
    await client.callTool({ name, arguments: args }, undefined, options),
  );
}

export { callTool, NO_PROGRESS };
