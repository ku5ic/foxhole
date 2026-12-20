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
  )
  // Commander exits 1 on a usage error, the code that means a score below the threshold. Set
  // before the commands are added, which copy it.
  .exitOverride((error) => {
    process.exit(error.exitCode === 0 ? 0 : 2);
  });

registerRunCommand(program);
registerCompareCommand(program);
registerReportCommand(program);
registerInitCommand(program);
registerMcpCommand(program);

program.parse(process.argv);
