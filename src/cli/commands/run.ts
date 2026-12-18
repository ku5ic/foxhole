import fs from "node:fs/promises";

import { Option } from "commander";
import type { Command } from "commander";

import { RunnerError } from "../../errors.js";
import { runAction } from "../action.js";
import { writeGithubOutputs } from "../github.js";
import { discoverConfig } from "../../config/discover.js";
import { resolveCliAuditOptions } from "../../config/resolve-cli-options.js";
import { debugEnabledByEnv } from "../../config/resolve-options.js";
import { createStderrLogger } from "../../log.js";
import { renderReport } from "../../report/index.js";
import type { RunOptions } from "../options.js";
import { checkCategorySchema } from "../../types/schema.js";
import type { AuditReport, OutputFormat } from "../../types/index.js";

// The run command's flags, in the order --help lists them.
const RUN_OPTIONS: Option[] = [
  new Option("--url <url>", "target URL"),
  new Option("--urls <urls>", "comma-separated list of URLs"),
  new Option("--build <path>", "path to static build directory"),
  new Option("--sitemap <url>", "sitemap or sitemap index whose same-origin page URLs to audit"),
  new Option("--max-urls <n>", "most pages a --sitemap run audits (default 50)"),
  new Option(
    "--checks <checks>",
    `comma-separated checks: ${checkCategorySchema.options.join(",")}`,
  ),
  new Option("--output <format>", "output format: markdown, json, sarif, or junit"),
  new Option("--out <path>", "file path for output"),
  new Option("--config <path>", "path to foxhole.config.json"),
  new Option("--threshold <n>", "fail if score drops below this value"),
  new Option("--throttling <preset>", "Lighthouse throttling preset: desktop, mobile, or none"),
  new Option("--concurrency <n>", "number of URLs to audit in parallel"),
  new Option("--perf-runs <n>", "Lighthouse runs per page; the median run is reported (1 to 10)"),
  new Option("--quiet", "suppress progress output"),
  new Option("--exclude-framework", "exclude framework findings from score computation"),
  new Option(
    "--header <name:value>",
    "HTTP header for the audited origin; repeatable. Lighthouse sends it to every host the page loads from",
  ).argParser((value: string, previous: string[] | undefined) =>
    previous === undefined ? [value] : [...previous, value],
  ),
  new Option("--storage-state <file>", "Playwright storage state file with cookies to send"),
  new Option("--wait-for <selector>", "CSS selector every page must show before checks run"),
  new Option(
    "--wait-timeout <ms>",
    "milliseconds allowed for navigation, --wait-for, and each config action (default 30000)",
  ),
  new Option(
    "--baseline <report>",
    "audit JSON whose findings count as accepted: reported, but left out of the score",
  ),
  new Option(
    "--source-maps <mode>",
    "resolve findings to source files: auto, on (warn when it fails), or off (default auto)",
  ),
  new Option(
    "--no-sandbox",
    "run Chromium without its sandbox (for root in a container); FOXHOLE_NO_SANDBOX=1 does the same",
  ),
];

const RUN_HELP_AFTER = `
Examples:
  foxhole run --url https://example.com
  foxhole run --urls https://example.com,https://example.com/about --checks a11y,perf
  foxhole run --build ./dist --urls /index.html,/about.html --threshold 80 --out report.json

Config file (foxhole.config.json) is auto-discovered in the current directory when --config is not set.`;

function registerRunCommand(program: Command): void {
  const command = program
    .command("run")
    .description("Run a frontend audit against a URL or local build");
  for (const option of RUN_OPTIONS) command.addOption(option);
  command
    .addHelpText("after", RUN_HELP_AFTER)
    .action((options: RunOptions) => runAction(() => handleRun(options)));
}

async function writeReport(
  report: AuditReport,
  outputFormat: OutputFormat,
  out: string | undefined,
): Promise<void> {
  const content = renderReport(report, outputFormat);
  if (out === undefined || out === "") {
    process.stdout.write(content);
  } else {
    await fs.writeFile(out, content, "utf8");
  }
}

async function handleRun(options: RunOptions): Promise<number> {
  const quiet = options.quiet ?? false;
  const discovered = await discoverConfig(options.config);
  if (discovered !== undefined && !quiet) {
    process.stderr.write(`Using config: ${discovered.path}\n`);
  }

  const { notes, outputFormat, out, ...settings } = await resolveCliAuditOptions(
    options,
    discovered,
  );
  if (!quiet) {
    for (const note of notes) process.stderr.write(`[foxhole] ${note}\n`);
  }

  // Loaded here, not at the top, so other commands and --help skip Lighthouse and Playwright.
  const { buildAuditReport, describeAuditErrors } = await import("../../audit/index.js");
  const log = createStderrLogger({ quiet, debug: debugEnabledByEnv() });
  const report = await buildAuditReport({ ...settings, log });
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
