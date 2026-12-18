import path from "node:path";

import { resolvePathInsideCwd } from "./cwd-path.js";
import { discoverConfig } from "./discover.js";
import { resolveTargets } from "./resolve-targets.js";
import { resolveAuth } from "./auth.js";
import { resolveSharedSettings } from "./resolve-options.js";
import type { AuditSettings } from "./resolve-options.js";
import { ConfigError } from "../errors.js";
import type { CheckCategory, InputMode } from "../types/index.js";

interface McpAuditInput {
  url?: string | undefined;
  urls?: string[] | undefined;
  checks?: CheckCategory[] | undefined;
  threshold?: number | undefined;
  config?: string | undefined;
  perf_runs?: number | undefined;
  build?: string | undefined;
}

// Headers come from the config only, since an agent cannot pass credentials, and are empty
// unless every target's origin is in the config's header_origins.
type ResolvedMcpAudit = AuditSettings & {
  urls: string[];
  inputMode: InputMode;
  // A build directory inside the working directory to serve; urls are then paths in it.
  build: string | undefined;
};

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
  const targets = resolveTargets(input, config, build !== undefined, {
    names: { url: "url", urls: "urls", build: "build" },
    missing:
      discovered === undefined
        ? "No URL provided. Pass url or urls, or set one in foxhole.config.json."
        : `${discovered.path} does not specify url or urls, and no url or urls were passed`,
  });

  const auth = await resolveAuth({}, discovered);

  // An agent passes only threshold and perf_runs; the other settings come from the config or
  // the defaults.
  const settings = resolveSharedSettings(
    { threshold: input.threshold, perfRuns: input.perf_runs },
    config,
  );

  return {
    ...settings,
    checks: forcedChecks ?? input.checks ?? settings.checks,
    blockPrivateNetwork: config?.allow_private_network !== true,
    headers: headersForTargets(auth.headers, targets.urls, config?.header_origins),
    storageState: auth.storageState,
    ...targets,
    build,
  };
}

export { resolveMcpAuditOptions };
export type { McpAuditInput, ResolvedMcpAudit };
