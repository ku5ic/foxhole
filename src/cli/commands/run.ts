import fs from "node:fs/promises";

import type { Command } from "commander";

import { ConfigError, FoxholeError, RunnerError, formatErrorChain } from "../../errors.js";
import { discoverConfig } from "../../config/discover.js";
import type { DiscoveredConfig } from "../../config/discover.js";
import type { FoxholeConfig } from "../../config/schema.js";
import { resolveRunOptions } from "../../config/resolve-options.js";
import { buildAuditReport } from "../../audit/index.js";
import { renderMarkdownReport } from "../../report/markdown.js";
import { serveStaticBuild } from "../../server/static.js";
import type { StaticServer } from "../../server/static.js";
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

function resolveUrls(
  options: RunOptions,
  serverUrl: string | null,
  config: FoxholeConfig | undefined,
): string[] {
  // CLI flags win; config fields are the fallback.
  const effectiveUrl = options.url ?? config?.url;
  if (effectiveUrl !== undefined) return [effectiveUrl];

  const parts =
    options.urls === undefined
      ? (config?.urls ?? [])
      : options.urls.split(",").map((s) => s.trim());

  return serverUrl === null
    ? parts
    : parts.map((u) => (u.startsWith("/") ? `${serverUrl}${u}` : u));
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
    .option("--quiet", "suppress progress output")
    .option("--exclude-framework", "exclude framework findings from score computation")
    .addHelpText(
      "after",
      `
Examples:
  foxhole run --url https://example.com
  foxhole run --urls https://example.com,https://example.com/about --checks a11y,perf
  foxhole run --build ./dist --urls /index.html,/about.html --threshold 80 --out report.json

Config file (foxhole.config.json) is auto-discovered in the current directory when --config is not set.`,
    )
    .action(async (options: RunOptions) => {
      try {
        const code = await handleRun(options);
        process.exit(code);
      } catch (error) {
        if (error instanceof FoxholeError) {
          process.stderr.write(`Error: ${error.message}\n`);
          process.exit(2);
        }
        process.stderr.write(`Unexpected error: ${formatErrorChain(error)}\n`);
        process.exit(2);
      }
    });
}

type AuditSettings = Pick<
  Parameters<typeof buildAuditReport>[0],
  "checks" | "quiet" | "threshold" | "throttling" | "concurrency" | "excludeFramework"
>;

async function auditTargets(
  mode: InputMode,
  options: RunOptions,
  config: FoxholeConfig | undefined,
  settings: AuditSettings,
): Promise<AuditReport> {
  let server: StaticServer | null = null;
  try {
    if (mode === "build" && options.build !== undefined) {
      server = await serveStaticBuild(options.build);
    }
    return await buildAuditReport({
      ...settings,
      urls: resolveUrls(options, server?.url ?? null, config),
      inputMode: mode,
      perfRuns: 1,
      sourceMaps: "auto",
    });
  } finally {
    if (server) await server.close();
  }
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

async function handleRun(options: RunOptions): Promise<number> {
  const discovered = await discoverConfig(options.config);
  const quiet = options.quiet ?? false;

  if (discovered !== undefined && !quiet) {
    process.stderr.write(`Using config: ${discovered.path}\n`);
  }

  const mode = validateInputMode(options, discovered);

  const { checks, threshold, outputFormat, throttling, concurrency, out, excludeFramework } =
    resolveRunOptions(options, discovered?.config);

  const report = await auditTargets(mode, options, discovered?.config, {
    checks,
    quiet,
    threshold,
    throttling,
    concurrency,
    excludeFramework,
  });
  await writeReport(report, outputFormat, out);

  if (report.pages.length > 0 && report.pages.every((p) => p.status === "errored")) {
    throw new RunnerError("no pages could be audited");
  }

  return report.meta.passed ? 0 : 1;
}

export { registerRunCommand, handleRun };
