import type { Command } from "commander";

import { runAction } from "../action.js";

function registerMcpCommand(program: Command): void {
  program
    .command("mcp")
    .description("Start the foxhole MCP server over stdio. Stays open until stdin closes.")
    // Loaded on use, so other commands skip the MCP SDK and the audit engines.
    .action(() =>
      runAction(async () => {
        const { startMcpServer } = await import("../../mcp/index.js");
        await startMcpServer();
      }),
    );
}

export { registerMcpCommand };
