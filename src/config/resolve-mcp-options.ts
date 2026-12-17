import path from "node:path";

import { resolvePathInsideCwd } from "./cwd-path.js";
import { discoverConfig } from "./discover.js";
import { resolveTargets } from "./resolve-targets.js";
import { resolveAuth } from "./auth.js";
import {
  resolveChecks,
  resolvePageSetup,
  resolveThreshold,
  sandboxAllowedByEnv,
} from "./resolve-options.js";
import {
  DEFAULT_CONCURRENCY,
  DEFAULT_EXCLUDE_FRAMEWORK,
  DEFAULT_PERF_RUNS,
  DEFAULT_THROTTLING,
} from "./defaults.js";
import { validatePerfRuns } from "./validate.js";
import { ConfigError } from "../errors.js";
import type { FoxholeConfig } from "./schema.js";
import type { CheckCategory, InputMode, PageAction, StorageState } from "../types/index.js";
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
  // From the config only; an agent cannot pass credentials. Empty unless every target's origin
  // is in the config's header_origins.
  headers: Record<string, string>;
  storageState: StorageState | undefined;
  waitFor: string | undefined;
  waitTimeout: number;
  actions: Record<string, PageAction[]>;
}

const MCP_CONFIG_NAME = "foxhole.config.json";

// Only the root config: one deeper, in node_modules or a cloned fixture, could carry
// allow_private_network, and the agent picking it may be steered by page content.
async function resolveMcpConfigPath(configPath: string): Promise<string> {
  const cwd = process.cwd();
  if (path.resolve(cwd, configPath) !== path.join(cwd, MCP_CONFIG_NAME)) {
    throw new ConfigError(`config must be the ${MCP_CONFIG_NAME} in ${cwd}`);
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
    excludeFramework: fromConfig.exclude_framework ?? DEFAULT_EXCLUDE_FRAMEWORK,
    blockPrivateNetwork: fromConfig.allow_private_network !== true,
  };
}

// An agent picks MCP targets, possibly steered by page content, so config headers go only to
// origins the config lists. A build path has no origin of its own and never matches.
function headersForTargets(
  headers: Record<string, string>,
  urls: string[],
  headerOrigins: string[] = [],
): Record<string, string> {
  const allowed = new Set(headerOrigins.map((entry) => new URL(entry).origin));
  const allListed = urls.every((url) => URL.canParse(url) && allowed.has(new URL(url).origin));
  return allListed ? headers : {};
}

async function resolveMcpAuditOptions(
  input: McpAuditInput,
  forcedChecks?: CheckCategory[],
): Promise<ResolvedMcpAudit> {
  const configPath =
    input.config === undefined ? undefined : await resolveMcpConfigPath(input.config);
  const discovered = await discoverConfig(configPath);
  const config = discovered?.config;
  const build =
    input.build === undefined ? undefined : await resolvePathInsideCwd(input.build, "build");
  const targets = resolveTargets(
    input,
    config,
    build !== undefined,
    { url: "url", urls: "urls", build: "build" },
    discovered === undefined
      ? "No URL provided. Pass url or urls, or set one in foxhole.config.json."
      : `${discovered.path} does not specify url or urls, and no url or urls were passed`,
  );

  const auth = await resolveAuth({}, discovered);

  return {
    ...configuredSettings(input, config ?? {}),
    headers: headersForTargets(auth.headers, targets.urls, config?.header_origins),
    storageState: auth.storageState,
    ...resolvePageSetup({}, config ?? {}),
    ...targets,
    build,
    checks: forcedChecks ?? input.checks ?? resolveChecks(undefined, config),
    threshold: resolveThreshold(input.threshold, config),
    sandbox: sandboxAllowedByEnv(),
  };
}

export { resolveMcpAuditOptions };
export type { McpAuditInput, ResolvedMcpAudit };
