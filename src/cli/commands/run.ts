import fs from "node:fs/promises";

import type { Command } from "commander";

import { ConfigError, RunnerError } from "../../errors.js";
import { runAction } from "../action.js";
import { discoverConfig } from "../../config/discover.js";
import type { DiscoveredConfig } from "../../config/discover.js";
import type { FoxholeConfig } from "../../config/schema.js";
import { resolveRunOptions } from "../../config/resolve-options.js";
import { buildAuditReport, countAuditErrors } from "../../audit/index.js";
import { renderMarkdownReport } from "../../report/markdown.js";
import type { RunOptions } from "../options.js";
import type { AuditReport } from "../../types/index.js";

type InputMode = "url" | "urls" | "build";

interface Targets {
  hasUrl: boolean;
  hasUrls: boolean;
  hasBuild: boolean;
}

function detectTargets(options: RunOptions, config: FoxholeConfig | undefined): Targets {
  const fromConfig: Partial<FoxholeConfig> = config ?? {};
  return {
    hasUrl: options.url !== undefined || fromConfig.url !== undefined,
    hasUrls: options.urls !== undefined || (fromConfig.urls?.length ?? 0) > 0,
    hasBuild: options.build !== undefined,
  };
}

const TARGET_CONFLICTS: { conflicts: (targets: Targets) => boolean; message: string }[] = [
  {
    conflicts: (targets) => targets.hasUrl && targets.hasUrls,
    message: "--url and --urls are mutually exclusive",
  },
  {
    conflicts: (targets) => targets.hasUrl && targets.hasBuild,
    message: "--url and --build are mutually exclusive",
  },
  {
    conflicts: (targets) => targets.hasBuild && !targets.hasUrls,
    message: "--build requires --urls",
  },
];

function validateInputMode(
  options: RunOptions,
  discovered: DiscoveredConfig | undefined,
): InputMode {
  const targets = detectTargets(options, discovered?.config);

  if (!targets.hasUrl && !targets.hasUrls && !targets.hasBuild) {
    throw new ConfigError(
      discovered === undefined
        ? "one of --url, --urls, or --build is required\nRun 'foxhole run --help' for usage."
        : `${discovered.path} does not specify url or urls, and no --url, --urls, or --build flag was given`,
    );
  }

  for (const { conflicts, message } of TARGET_CONFLICTS) {
    if (conflicts(targets)) throw new ConfigError(message);
  }

  if (targets.hasBuild) return "build";
  return targets.hasUrl ? "url" : "urls";
}

function resolveUrls(options: RunOptions, config: FoxholeConfig | undefined): string[] {
  // CLI flags win; config fields are the fallback.
  const effectiveUrl = options.url ?? config?.url;
  if (effectiveUrl !== undefined) return [effectiveUrl];

  return options.urls === undefined
    ? (config?.urls ?? [])
    : options.urls.split(",").map((s) => s.trim());
}

function registerRunCommand(program: Command): void {
  program
    .command("run")
    .description("Run a frontend audit against a URL or local build")
    .option("--url <url>", "target URL")
    .option("--urls <urls>", "comma-separated list of URLs")
    .option("--build <path>", "path to static build directory")
    .option("--checks <checks>", "comma-separated checks: perf,a11y,semantic,bundle")
    .option("--output <format>", "output format: json or markdown")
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

type AuditSettings = Pick<
  Parameters<typeof buildAuditReport>[0],
  | "checks"
  | "quiet"
  | "threshold"
  | "throttling"
  | "concurrency"
  | "perfRuns"
  | "excludeFramework"
  | "sandbox"
>;

function auditTargets(
  mode: InputMode,
  options: RunOptions,
  config: FoxholeConfig | undefined,
  settings: AuditSettings,
): Promise<AuditReport> {
  return buildAuditReport({
    ...settings,
    urls: resolveUrls(options, config),
    inputMode: mode,
    sourceMaps: "auto",
    build: mode === "build" ? options.build : undefined,
  });
}

async function writeReport(
  report: AuditReport,
  outputFormat: "json" | "markdown",
  out: string | undefined,
): Promise<void> {
  const content =
    outputFormat === "json" ? JSON.stringify(report, null, 2) : renderMarkdownReport(report);
  if (out) {
    await fs.writeFile(out, content, "utf8");
  } else {
    process.stdout.write(content);
  }
}

function describeAuditErrors(errors: { pages: number; checks: number }, pageCount: number): string {
  const parts = [
    errors.pages > 0
      ? `${String(errors.pages)} of ${String(pageCount)} pages could not be audited`
      : "",
    errors.checks > 0 ? `${String(errors.checks)} checks errored` : "",
  ].filter((part) => part !== "");
  return `${parts.join(" and ")}; the report lists each error`;
}

async function handleRun(options: RunOptions): Promise<number> {
  const discovered = await discoverConfig(options.config);
  const quiet = options.quiet ?? false;

  if (discovered !== undefined && !quiet) {
    process.stderr.write(`Using config: ${discovered.path}\n`);
  }

  const mode = validateInputMode(options, discovered);

  const { outputFormat, out, ...settings } = resolveRunOptions(options, discovered?.config);

  const report = await auditTargets(mode, options, discovered?.config, { ...settings, quiet });
  await writeReport(report, outputFormat, out);

  const errors = countAuditErrors(report.pages);
  if (errors.pages > 0 || errors.checks > 0) {
    throw new RunnerError(describeAuditErrors(errors, report.pages.length));
  }

  return report.meta.passed ? 0 : 1;
}

export { registerRunCommand };
/**
@internal
*/
export { handleRun };
