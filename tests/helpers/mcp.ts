import type { ToolContext } from "../../src/mcp/tool.js";

// A tool context for handler tests that ignore progress.
const NO_PROGRESS: ToolContext = { reportProgress: () => undefined };

export { NO_PROGRESS };
