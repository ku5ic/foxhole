import { Command } from "commander";

import { registerRunCommand } from "./commands/run.js";
import { registerCompareCommand } from "./commands/compare.js";
import { registerReportCommand } from "./commands/report.js";
import { registerInitCommand } from "./commands/init.js";
import { registerMcpCommand } from "./commands/mcp.js";
import { readFoxholeVersion } from "../version.js";

const program = new Command();

program
  .name("foxhole")
  .version(readFoxholeVersion())
  .description(
    "Frontend audit CLI. Audits URLs and local builds for accessibility, performance, semantics, and bundle issues.",
  );

registerRunCommand(program);
registerCompareCommand(program);
registerReportCommand(program);
registerInitCommand(program);
registerMcpCommand(program);

program.parse(process.argv);
