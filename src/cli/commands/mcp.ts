import type { Command } from "commander";

import { runAction } from "../action.js";
import { startMcpServer } from "../../mcp/index.js";

function registerMcpCommand(program: Command): void {
  program
    .command("mcp")
    .description("Start the foxhole MCP server over stdio. Stays open until stdin closes.")
    .action(() => runAction(startMcpServer));
}

export { registerMcpCommand };
