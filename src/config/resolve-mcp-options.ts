import path from "node:path";

import { resolvePathInsideCwd } from "./cwd-path.js";
import { discoverConfig } from "./discover.js";
import type { DiscoveredConfig } from "./discover.js";
import { resolveChecks, resolveThreshold, sandboxAllowedByEnv } from "./resolve-options.js";
import { DEFAULT_CONCURRENCY, DEFAULT_PERF_RUNS, DEFAULT_THROTTLING } from "./defaults.js";
import { validatePerfRuns } from "./validate.js";
import { ConfigError } from "../errors.js";
import type { FoxholeConfig } from "./schema.js";
import type { CheckCategory, InputMode } from "../types/index.js";
import type { ThrottlingPreset } from "../types/index.js";

interface McpAuditInput {
  url?: string | undefined;
  urls?: string[] | undefined;
  checks?: CheckCategory[] | undefined;
  threshold?: number | undefined;
  config?: string | undefined;
  perf_runs?: number | undefined;
  build?: string | undefined;
}

interface ResolvedMcpAudit {
  urls: string[];
  inputMode: InputMode;
  checks: CheckCategory[];
  threshold: number | undefined;
  throttling: ThrottlingPreset;
  concurrency: number;
  perfRuns: number;
  excludeFramework: boolean;
  sandbox: boolean;
  blockPrivateNetwork: boolean;
  // A build directory inside the working directory to serve; urls are then paths in it.
  build: string | undefined;
}

function resolveMcpUrls(
  input: McpAuditInput,
  discovered: DiscoveredConfig | undefined,
): { urls: string[]; inputMode: InputMode } {
  if (input.url !== undefined) return { urls: [input.url], inputMode: "url" };
  if (input.urls !== undefined) return { urls: input.urls, inputMode: "urls" };
  const config = discovered?.config;
  if (config?.url !== undefined) return { urls: [config.url], inputMode: "url" };
  if (config?.urls !== undefined && config.urls.length > 0) {
    return { urls: config.urls, inputMode: "urls" };
  }
  throw new ConfigError(
    discovered === undefined
      ? "No URL provided. Pass url or urls, or set one in foxhole.config.json."
      : `${discovered.path} does not specify url or urls, and no url or urls were passed`,
  );
}

const MCP_CONFIG_NAME = "foxhole.config.json";

async function resolveMcpConfigPath(configPath: string): Promise<string> {
  if (path.basename(configPath) !== MCP_CONFIG_NAME) {
    throw new ConfigError(`config must be a ${MCP_CONFIG_NAME} inside ${process.cwd()}`);
  }
  return resolvePathInsideCwd(configPath, "config");
}

type ConfiguredSettings = Pick<
  ResolvedMcpAudit,
  "throttling" | "concurrency" | "perfRuns" | "excludeFramework" | "blockPrivateNetwork"
>;

// Settings an agent cannot pass, perf_runs aside, so they come from the config or the defaults.
function configuredSettings(
  input: McpAuditInput,
  fromConfig: Partial<FoxholeConfig>,
): ConfiguredSettings {
  return {
    throttling: fromConfig.throttling ?? DEFAULT_THROTTLING,
    concurrency: fromConfig.concurrency ?? DEFAULT_CONCURRENCY,
    perfRuns: validatePerfRuns(input.perf_runs ?? fromConfig.perf_runs ?? DEFAULT_PERF_RUNS),
    excludeFramework: fromConfig.exclude_framework ?? false,
    blockPrivateNetwork: fromConfig.allow_private_network !== true,
  };
}

async function resolveMcpAuditOptions(
  input: McpAuditInput,
  forcedChecks?: CheckCategory[],
): Promise<ResolvedMcpAudit> {
  if (input.url !== undefined && input.urls !== undefined) {
    throw new ConfigError("url and urls are mutually exclusive");
  }

  const configPath =
    input.config === undefined ? undefined : await resolveMcpConfigPath(input.config);
  const discovered = await discoverConfig(configPath);
  const config = discovered?.config;
  const build =
    input.build === undefined ? undefined : await resolvePathInsideCwd(input.build, "build");
  const { urls, inputMode } = resolveMcpUrls(input, discovered);

  return {
    ...configuredSettings(input, config ?? {}),
    urls,
    inputMode: build === undefined ? inputMode : "build",
    build,
    checks: forcedChecks ?? input.checks ?? resolveChecks(undefined, config),
    threshold: resolveThreshold(input.threshold, config),
    sandbox: sandboxAllowedByEnv(),
  };
}

export { resolveMcpAuditOptions };
export type { McpAuditInput, ResolvedMcpAudit };
