import { discoverConfig } from "./discover.js";
import type { DiscoveredConfig } from "./discover.js";
import {
  resolveChecks,
  resolveThreshold,
  sandboxAllowedByEnv,
  splitList,
} from "./resolve-options.js";
import { DEFAULT_CONCURRENCY, DEFAULT_THROTTLING } from "./defaults.js";
import { ConfigError } from "../errors.js";
import type { FoxholeConfig } from "./schema.js";
import type { CheckCategory, InputMode } from "../types/index.js";
import type { ThrottlingPreset } from "../types/index.js";

interface McpAuditInput {
  url?: string | undefined;
  urls?: string | undefined;
  checks?: string | undefined;
  threshold?: number | undefined;
  config?: string | undefined;
}

interface ResolvedMcpAudit {
  urls: string[];
  inputMode: InputMode;
  checks: CheckCategory[];
  threshold: number | undefined;
  throttling: ThrottlingPreset;
  concurrency: number;
  excludeFramework: boolean;
  sandbox: boolean;
}

function resolveMcpUrls(
  input: McpAuditInput,
  discovered: DiscoveredConfig | undefined,
): { urls: string[]; inputMode: InputMode } {
  if (input.url !== undefined) return { urls: [input.url], inputMode: "url" };
  if (input.urls !== undefined) return { urls: splitList(input.urls), inputMode: "urls" };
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

async function resolveMcpAuditOptions(
  input: McpAuditInput,
  forcedChecks?: CheckCategory[],
): Promise<ResolvedMcpAudit> {
  if (input.url !== undefined && input.urls !== undefined) {
    throw new ConfigError("url and urls are mutually exclusive");
  }

  const discovered = await discoverConfig(input.config);
  const config = discovered?.config;
  const fromConfig: Partial<FoxholeConfig> = config ?? {};

  return {
    ...resolveMcpUrls(input, discovered),
    checks: forcedChecks ?? resolveChecks(input.checks, config),
    threshold: resolveThreshold(input.threshold, config),
    throttling: fromConfig.throttling ?? DEFAULT_THROTTLING,
    concurrency: fromConfig.concurrency ?? DEFAULT_CONCURRENCY,
    excludeFramework: fromConfig.exclude_framework ?? false,
    sandbox: sandboxAllowedByEnv(),
  };
}

export { resolveMcpAuditOptions };
