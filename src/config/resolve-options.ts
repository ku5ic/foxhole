import {
  DEFAULT_CHECKS,
  DEFAULT_CONCURRENCY,
  DEFAULT_EXCLUDE_FRAMEWORK,
  DEFAULT_OUTPUT,
  DEFAULT_PERF_RUNS,
  DEFAULT_SOURCE_MAPS,
  DEFAULT_THROTTLING,
  DEFAULT_WAIT_TIMEOUT_MS,
} from "./defaults.js";
import {
  validateChecks,
  validatePerfRuns,
  validatePositiveInteger,
  validateThreshold,
} from "./validate.js";
import { ConfigError } from "../errors.js";
import {
  outputFormatSchema,
  sourceMapsModeSchema,
  throttlingPresetSchema,
} from "../types/schema.js";
import type { FoxholeConfig } from "./schema.js";
import type {
  CheckCategory,
  OutputFormat,
  PageAction,
  SourceMapsMode,
  StorageState,
  ThrottlingPreset,
} from "../types/index.js";

// Everything an audit runs with, every default filled. The CLI and MCP resolvers return it.
interface AuditSettings {
  checks: CheckCategory[];
  threshold: number | undefined;
  throttling: ThrottlingPreset;
  concurrency: number;
  // Lighthouse runs per page; the median run is reported.
  perfRuns: number;
  excludeFramework: boolean;
  sandbox: boolean;
  // Route Chromium through the network guard, refusing private and link-local addresses.
  blockPrivateNetwork: boolean;
  // Sent to each audited page's origin, and by Lighthouse to every host.
  headers: Record<string, string>;
  storageState: StorageState | undefined;
  // A selector each page must show before checks run, and the time allowed for navigation,
  // that wait, and each action.
  waitFor: string | undefined;
  waitTimeout: number;
  // Whether to resolve findings to source files: off skips it, on warns when it fails.
  sourceMaps: SourceMapsMode;
  // Steps run on a page before its checks, keyed by the urls entry as written; a key naming no
  // audited target is unused.
  actions: Record<string, PageAction[]>;
}

// The settings both entry points resolve the same way: flag, then config, then default.
type SharedSettings = Omit<AuditSettings, "blockPrivateNetwork" | "headers" | "storageState">;

type ResolvedRunOptions = SharedSettings & {
  outputFormat: OutputFormat;
  out: string | undefined;
};

interface SettingFlags {
  checks?: string;
  threshold?: number | undefined;
  throttling?: string;
  concurrency?: number | undefined;
  perfRuns?: number | undefined;
  excludeFramework?: boolean;
  sandbox?: boolean;
  waitFor?: string;
  waitTimeout?: number | undefined;
  sourceMaps?: string;
}

function splitList(raw: string): string[] {
  return raw.split(",").map((s) => s.trim());
}

// Flag wins, then config, then the default.
function pick<T>(flag: T | undefined, fromConfig: T | undefined, fallback: T): T {
  return flag ?? fromConfig ?? fallback;
}

// FOXHOLE_NO_SANDBOX=1 turns the Chromium sandbox off where a flag can't be passed, as for MCP.
function sandboxAllowedByEnv(): boolean {
  return process.env["FOXHOLE_NO_SANDBOX"] !== "1";
}

// FOXHOLE_DEBUG=1 adds debug lines, such as catalog gaps, to stderr.
function debugEnabledByEnv(): boolean {
  return process.env["FOXHOLE_DEBUG"] === "1";
}

function resolveChecks(flag: string | undefined, config?: FoxholeConfig): CheckCategory[] {
  return flag === undefined ? (config?.checks ?? DEFAULT_CHECKS) : validateChecks(splitList(flag));
}

function resolveThreshold(flag: number | undefined, config?: FoxholeConfig): number | undefined {
  const raw = flag ?? config?.threshold;
  return raw === undefined ? undefined : validateThreshold(raw);
}

// The value of a flag that takes one of a fixed set of words.
function parseChoice<const T extends string>(flag: string, choices: readonly T[], raw: string): T {
  const choice = choices.find((candidate) => candidate === raw);
  if (choice === undefined) {
    throw new ConfigError(`${flag} must be one of: ${choices.join(", ")} (got "${raw}")`);
  }
  return choice;
}

function parseOutputFormat(raw: string): OutputFormat {
  return parseChoice("--output", outputFormatSchema.options, raw);
}

type PageSetup = Pick<SharedSettings, "waitFor" | "waitTimeout" | "actions">;

// What each page waits for and does before its checks. Actions come from the config only.
function resolvePageSetup(
  flags: { waitFor?: string | undefined; waitTimeout?: number | undefined },
  config: Partial<FoxholeConfig>,
): PageSetup {
  return {
    waitFor: flags.waitFor ?? config.wait_for,
    waitTimeout: validatePositiveInteger(
      "--wait-timeout",
      pick(flags.waitTimeout, config.wait_timeout, DEFAULT_WAIT_TIMEOUT_MS),
      "number of milliseconds",
    ),
    actions: config.actions ?? {},
  };
}

function resolveSharedSettings(flags: SettingFlags, config?: FoxholeConfig): SharedSettings {
  const fromConfig: Partial<FoxholeConfig> = config ?? {};
  return {
    checks: resolveChecks(flags.checks, config),
    threshold: resolveThreshold(flags.threshold, config),
    throttling: parseChoice(
      "--throttling",
      throttlingPresetSchema.options,
      pick(flags.throttling, fromConfig.throttling, DEFAULT_THROTTLING),
    ),
    concurrency: validatePositiveInteger(
      "--concurrency",
      pick(flags.concurrency, fromConfig.concurrency, DEFAULT_CONCURRENCY),
    ),
    perfRuns: validatePerfRuns(pick(flags.perfRuns, fromConfig.perf_runs, DEFAULT_PERF_RUNS)),
    excludeFramework: pick(
      flags.excludeFramework,
      fromConfig.exclude_framework,
      DEFAULT_EXCLUDE_FRAMEWORK,
    ),
    sandbox: flags.sandbox !== false && sandboxAllowedByEnv(),
    sourceMaps: parseChoice(
      "--source-maps",
      sourceMapsModeSchema.options,
      pick(flags.sourceMaps, fromConfig.source_maps, DEFAULT_SOURCE_MAPS),
    ),
    ...resolvePageSetup(flags, fromConfig),
  };
}

function resolveRunOptions(
  flags: SettingFlags & { output?: string; out?: string },
  config?: FoxholeConfig,
): ResolvedRunOptions {
  return {
    ...resolveSharedSettings(flags, config),
    outputFormat: parseOutputFormat(pick(flags.output, config?.output, DEFAULT_OUTPUT)),
    out: flags.out ?? config?.out,
  };
}

export {
  debugEnabledByEnv,
  parseChoice,
  parseOutputFormat,
  resolveRunOptions,
  resolveSharedSettings,
  splitList,
};
export type { AuditSettings };
