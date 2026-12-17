import type { Command } from "commander";

import { runAction } from "../action.js";
import { readAuditReport } from "../../audit/read-report.js";
import { parseOutputFormat } from "../../config/resolve-options.js";
import { renderReport } from "../../report/index.js";

function registerReportCommand(program: Command): void {
  program
    .command("report")
    .description("Generate a report from a JSON audit file")
    .argument("<input>", "path to a JSON audit file")
    .option("--output <format>", "output format: markdown, json, sarif, or junit", "markdown")
    .action((inputPath: string, options: { output: string }) =>
      runAction(async () => {
        const format = parseOutputFormat(options.output);
        const report = await readAuditReport(inputPath);
        process.stdout.write(renderReport(report, format));
      }),
    );
}

export { registerReportCommand };
