import { MAX_PERF_RUNS } from "./defaults.js";
import { ConfigError } from "../errors.js";
import { checkCategorySchema } from "../types/schema.js";
import type { CheckCategory } from "../types/index.js";

// Blocks non-http(s) protocols (file:, javascript:, data:) from being used as audit targets.
// Private addresses are refused at connection time, for MCP audits, by src/runner/network-guard.ts.
const ALLOWED_URL_PROTOCOLS = new Set(["http:", "https:"]);

function validateUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ConfigError(`Invalid URL: "${raw}"`);
  }
  if (!ALLOWED_URL_PROTOCOLS.has(parsed.protocol)) {
    throw new ConfigError(
      `URL protocol "${parsed.protocol}" is not allowed; only http and https are supported`,
    );
  }
  // Strip credentials so they never appear in report output or stderr.
  parsed.username = "";
  parsed.password = "";
  return parsed.href;
}

function validateChecks(raw: string[]): CheckCategory[] {
  const result: CheckCategory[] = [];
  for (const item of raw) {
    const parsed = checkCategorySchema.safeParse(item);
    if (!parsed.success) {
      throw new ConfigError(
        `Invalid check category "${item}"; valid values are: ${checkCategorySchema.options.join(", ")}`,
      );
    }
    result.push(parsed.data);
  }
  return result;
}

function validateThreshold(raw: number): number {
  if (!Number.isFinite(raw) || raw < 0 || raw > 100) {
    throw new ConfigError(`--threshold must be a number between 0 and 100 (got ${String(raw)})`);
  }
  return raw;
}

function validatePositiveInteger(flag: string, raw: number, unit = "integer"): number {
  if (!Number.isSafeInteger(raw) || raw < 1) {
    throw new ConfigError(`${flag} must be a positive ${unit} (got ${String(raw)})`);
  }
  return raw;
}

// Plain decimal text only: Number() alone also reads hex, binary, octal, exponents and spaces.
const DECIMAL_NUMBER = /^-?\d+(\.\d+)?$/;

// A numeric flag's text as typed, read once here so its error can quote it.
function parseNumberFlag(flag: string, raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  if (!DECIMAL_NUMBER.test(raw)) {
    throw new ConfigError(`${flag} must be a number (got "${raw}")`);
  }
  return Number(raw);
}

function validatePerfRuns(raw: number): number {
  if (!Number.isSafeInteger(raw) || raw < 1 || raw > MAX_PERF_RUNS) {
    throw new ConfigError(
      `--perf-runs must be an integer from 1 to ${String(MAX_PERF_RUNS)} (got ${String(raw)})`,
    );
  }
  return raw;
}

export {
  validateUrl,
  validateChecks,
  validateThreshold,
  validatePerfRuns,
  validatePositiveInteger,
  parseNumberFlag,
};
