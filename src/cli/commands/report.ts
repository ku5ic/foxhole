import type { Command } from "commander";

import { runAction } from "../action.js";
import { readAuditReport } from "../../audit/read-report.js";
import { renderMarkdownReport } from "../../report/markdown.js";

function registerReportCommand(program: Command): void {
  program
    .command("report")
    .description("Generate a report from a JSON audit file")
    .argument("<input>", "path to a JSON audit file")
    .option("--output <format>", "output format: json or markdown", "markdown")
    .action((inputPath: string, options: { output: string }) =>
      runAction(async () => {
        const report = await readAuditReport(inputPath);
        process.stdout.write(
          options.output === "json"
            ? JSON.stringify(report, null, 2)
            : renderMarkdownReport(report),
        );
      }),
    );
}

export { registerReportCommand };
