import fs from "node:fs/promises";

import type { Command } from "commander";

import { RunnerError } from "../../errors.js";
import { runAction } from "../action.js";
import { writeGithubOutputs } from "../github.js";
import { resolveCliAuditOptions } from "../../config/resolve-cli-options.js";
import { debugEnabledByEnv } from "../../config/resolve-options.js";
import { createStderrLogger } from "../../log.js";
import { buildAuditReport, describeAuditErrors } from "../../audit/index.js";
import { renderReport } from "../../report/index.js";
import type { RunOptions } from "../options.js";
import { checkCategorySchema } from "../../types/schema.js";
import type { AuditReport, OutputFormat } from "../../types/index.js";

function registerRunCommand(program: Command): void {
  program
    .command("run")
    .description("Run a frontend audit against a URL or local build")
    .option("--url <url>", "target URL")
    .option("--urls <urls>", "comma-separated list of URLs")
    .option("--build <path>", "path to static build directory")
    .option("--sitemap <url>", "sitemap or sitemap index whose same-origin page URLs to audit")
    .option("--max-urls <n>", "most pages a --sitemap run audits (default 50)", Number.parseInt)
    .option("--checks <checks>", `comma-separated checks: ${checkCategorySchema.options.join(",")}`)
    .option("--output <format>", "output format: markdown, json, sarif, or junit")
    .option("--out <path>", "file path for output")
    .option("--config <path>", "path to foxhole.config.json")
    .option("--threshold <n>", "fail if score drops below this value", Number.parseFloat)
    .option("--throttling <preset>", "Lighthouse throttling preset: desktop, mobile, or none")
    .option("--concurrency <n>", "number of URLs to audit in parallel", Number.parseInt)
    .option(
      "--perf-runs <n>",
      "Lighthouse runs per page; the median run is reported (1 to 10)",
      Number.parseInt,
    )
    .option("--quiet", "suppress progress output")
    .option("--exclude-framework", "exclude framework findings from score computation")
    .option(
      "--header <name:value>",
      "HTTP header for the audited origin; repeatable. Lighthouse sends it to every host the page loads from",
      (value: string, previous: string[] | undefined) =>
        previous === undefined ? [value] : [...previous, value],
    )
    .option("--storage-state <file>", "Playwright storage state file with cookies to send")
    .option("--wait-for <selector>", "CSS selector every page must show before checks run")
    .option(
      "--wait-timeout <ms>",
      "milliseconds allowed for navigation, --wait-for, and each config action (default 30000)",
      Number.parseInt,
    )
    .option(
      "--baseline <report>",
      "audit JSON whose findings count as accepted: reported, but left out of the score",
    )
    .option(
      "--no-sandbox",
      "run Chromium without its sandbox (for root in a container); FOXHOLE_NO_SANDBOX=1 does the same",
    )
    .addHelpText(
      "after",
      `
Examples:
  foxhole run --url https://example.com
  foxhole run --urls https://example.com,https://example.com/about --checks a11y,perf
  foxhole run --build ./dist --urls /index.html,/about.html --threshold 80 --out report.json

Config file (foxhole.config.json) is auto-discovered in the current directory when --config is not set.`,
    )
    .action((options: RunOptions) => runAction(() => handleRun(options)));
}

async function writeReport(
  report: AuditReport,
  outputFormat: OutputFormat,
  out: string | undefined,
): Promise<void> {
  const content = renderReport(report, outputFormat);
  if (out) {
    await fs.writeFile(out, content, "utf8");
  } else {
    process.stdout.write(content);
  }
}

async function handleRun(options: RunOptions): Promise<number> {
  const quiet = options.quiet ?? false;
  const { configPath, notes, outputFormat, out, ...settings } =
    await resolveCliAuditOptions(options);

  if (!quiet) {
    if (configPath !== undefined) process.stderr.write(`Using config: ${configPath}\n`);
    for (const note of notes) process.stderr.write(`[foxhole] ${note}\n`);
  }

  const log = createStderrLogger({ quiet, debug: debugEnabledByEnv() });
  const report = await buildAuditReport({ ...settings, log, sourceMaps: "auto" });
  await writeReport(report, outputFormat, out);
  await writeGithubOutputs(report);

  const auditErrors = describeAuditErrors(report.pages);
  if (auditErrors !== undefined) throw new RunnerError(auditErrors);

  return report.meta.passed ? 0 : 1;
}

export { registerRunCommand };
/**
@internal
*/
export { handleRun };
