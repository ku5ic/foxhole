import type { Command } from "commander";

import { ConfigError } from "../../errors.js";
import { runAction } from "../action.js";
import { parseNumberFlag } from "../options.js";
import { readAuditReport } from "../../audit/read-report.js";
import { compareVerdict, diffReports } from "../../audit/diff.js";
import { parseChoice } from "../../config/resolve-options.js";
import { severitySchema } from "../../types/schema.js";

interface CompareOptions {
  threshold?: number;
  failOnNew?: string;
}

async function handleCompare(
  beforePath: string,
  afterPath: string,
  options: CompareOptions,
): Promise<number> {
  if (options.threshold !== undefined && Number.isNaN(options.threshold)) {
    throw new ConfigError("--threshold must be a number");
  }
  const failOnNew =
    options.failOnNew === undefined
      ? undefined
      : parseChoice("--fail-on-new", severitySchema.options, options.failOnNew);

  const before = await readAuditReport(beforePath);
  const after = await readAuditReport(afterPath);
  const diff = diffReports(before, after);

  process.stdout.write(JSON.stringify(diff, null, 2));

  return compareVerdict(diff, { threshold: options.threshold, failOnNew }) === "fail" ? 1 : 0;
}

function registerCompareCommand(program: Command): void {
  program
    .command("compare")
    .description("Compare two audit reports and show regressions and improvements")
    .argument("<before>", "path to the baseline audit JSON file")
    .argument("<after>", "path to the new audit JSON file")
    .option(
      "--threshold <n>",
      "exit with code 1 if score_delta is below this value",
      parseNumberFlag,
    )
    .option(
      "--fail-on-new <severity>",
      "exit with code 1 if the after report has a new finding this severe or worse: critical, major, or minor",
    )
    .action((beforePath: string, afterPath: string, options: CompareOptions) =>
      runAction(() => handleCompare(beforePath, afterPath, options)),
    );
}

export { registerCompareCommand };
/**
@internal
*/
export { handleCompare };
