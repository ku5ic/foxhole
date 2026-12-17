import {
  DEFAULT_CHECKS,
  DEFAULT_CONCURRENCY,
  DEFAULT_OUTPUT,
  DEFAULT_PERF_RUNS,
  DEFAULT_THROTTLING,
} from "./defaults.js";
import {
  validateChecks,
  validateConcurrency,
  validatePerfRuns,
  validateThreshold,
} from "./validate.js";
import { ConfigError } from "../errors.js";
import { outputFormatSchema } from "../types/schema.js";
import type { FoxholeConfig } from "./schema.js";
import type { CheckCategory, OutputFormat } from "../types/index.js";
import type { ThrottlingPreset } from "../types/index.js";

interface ResolvedRunOptions {
  checks: CheckCategory[];
  threshold: number | undefined;
  outputFormat: OutputFormat;
  throttling: ThrottlingPreset;
  concurrency: number;
  perfRuns: number;
  out: string | undefined;
  excludeFramework: boolean;
  sandbox: boolean;
}

const VALID_THROTTLING: ReadonlySet<ThrottlingPreset> = new Set(["desktop", "mobile", "none"]);

function splitList(raw: string): string[] {
  return raw.split(",").map((s) => s.trim());
}

// Flag wins, then config, then the default.
function pick<T>(flag: T | undefined, fromConfig: T | undefined, fallback: T): T {
  return flag ?? fromConfig ?? fallback;
}

// FOXHOLE_NO_SANDBOX=1 turns the Chromium sandbox off where a flag can't be passed, as for MCP.
function sandboxAllowedByEnv(): boolean {
  return process.env.FOXHOLE_NO_SANDBOX !== "1";
}

function resolveChecks(flag: string | undefined, config?: FoxholeConfig): CheckCategory[] {
  return flag === undefined ? (config?.checks ?? DEFAULT_CHECKS) : validateChecks(splitList(flag));
}

function resolveThreshold(flag: number | undefined, config?: FoxholeConfig): number | undefined {
  const raw = flag ?? config?.threshold;
  return raw === undefined ? undefined : validateThreshold(raw);
}

function parseOutputFormat(raw: string): OutputFormat {
  const parsed = outputFormatSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ConfigError(
      `--output must be one of: ${outputFormatSchema.options.join(", ")} (got "${raw}")`,
    );
  }
  return parsed.data;
}

function parseThrottling(raw: string): ThrottlingPreset {
  if (!VALID_THROTTLING.has(raw as ThrottlingPreset)) {
    throw new ConfigError(`--throttling must be one of: desktop, mobile, none (got "${raw}")`);
  }
  return raw as ThrottlingPreset;
}

function resolveRunOptions(
  rawOptions: {
    checks?: string;
    threshold?: number;
    output?: string;
    throttling?: string;
    concurrency?: number;
    perfRuns?: number;
    out?: string;
    excludeFramework?: boolean;
    sandbox?: boolean;
  },
  config?: FoxholeConfig,
): ResolvedRunOptions {
  const fromConfig: Partial<FoxholeConfig> = config ?? {};
  return {
    checks: resolveChecks(rawOptions.checks, config),
    threshold: resolveThreshold(rawOptions.threshold, config),
    outputFormat: parseOutputFormat(pick(rawOptions.output, fromConfig.output, DEFAULT_OUTPUT)),
    throttling: parseThrottling(
      pick(rawOptions.throttling, fromConfig.throttling, DEFAULT_THROTTLING),
    ),
    concurrency: validateConcurrency(
      pick(rawOptions.concurrency, fromConfig.concurrency, DEFAULT_CONCURRENCY),
    ),
    perfRuns: validatePerfRuns(pick(rawOptions.perfRuns, fromConfig.perf_runs, DEFAULT_PERF_RUNS)),
    out: rawOptions.out ?? fromConfig.out,
    excludeFramework: pick(rawOptions.excludeFramework, fromConfig.exclude_framework, false),
    sandbox: rawOptions.sandbox !== false && sandboxAllowedByEnv(),
  };
}

export {
  parseOutputFormat,
  resolveRunOptions,
  resolveChecks,
  resolveThreshold,
  sandboxAllowedByEnv,
  splitList,
};
