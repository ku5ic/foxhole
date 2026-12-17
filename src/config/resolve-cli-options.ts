import { resolveAuth } from "./auth.js";
import { discoverConfig } from "./discover.js";
import type { DiscoveredConfig } from "./discover.js";
import { resolveRunOptions, splitList } from "./resolve-options.js";
import type { AuditSettings } from "./resolve-options.js";
import { resolveTargets } from "./resolve-targets.js";
import { resolveSitemapTargets } from "./sitemap.js";
import type { InputMode } from "../types/index.js";

// The run command's flags, as Commander parses them.
interface CliAuditInput {
  url?: string;
  urls?: string;
  build?: string;
  sitemap?: string;
  maxUrls?: number;
  config?: string;
  checks?: string;
  output?: string;
  out?: string;
  threshold?: number;
  throttling?: string;
  concurrency?: number;
  perfRuns?: number;
  excludeFramework?: boolean;
  sandbox?: boolean;
  header?: string[];
  storageState?: string;
  waitFor?: string;
  waitTimeout?: number;
  baseline?: string;
}

interface CliTargets {
  urls: string[];
  inputMode: InputMode;
  // Progress lines about the targets, such as sitemap URLs dropped.
  notes: string[];
}

type ResolvedCliAudit = AuditSettings &
  Pick<ReturnType<typeof resolveRunOptions>, "outputFormat" | "out"> &
  CliTargets & {
    build: string | undefined;
    baseline: string | undefined;
    // The config file used, if one was found or passed.
    configPath: string | undefined;
  };

const CLI_TARGET_NAMES = { url: "--url", urls: "--urls", build: "--build" };

async function resolveCliTargets(
  input: CliAuditInput,
  discovered: DiscoveredConfig | undefined,
): Promise<CliTargets> {
  if (input.sitemap !== undefined) {
    return resolveSitemapTargets({ ...input, sitemap: input.sitemap });
  }
  const targets = resolveTargets(
    { url: input.url, urls: input.urls === undefined ? undefined : splitList(input.urls) },
    discovered?.config,
    input.build !== undefined,
    {
      names: CLI_TARGET_NAMES,
      missing:
        discovered === undefined
          ? "one of --url, --urls, or --build is required\nRun 'foxhole run --help' for usage."
          : `${discovered.path} does not specify url or urls, and no --url, --urls, or --build flag was given`,
    },
  );
  return { ...targets, notes: [] };
}

// Flags win over the config file, and the config over the defaults.
async function resolveCliAuditOptions(input: CliAuditInput): Promise<ResolvedCliAudit> {
  const discovered = await discoverConfig(input.config);
  const targets = await resolveCliTargets(input, discovered);
  const settings = resolveRunOptions(input, discovered?.config);
  const auth = await resolveAuth(input, discovered);
  return {
    ...settings,
    ...auth,
    // The CLI audits what its user names, private addresses included.
    blockPrivateNetwork: false,
    ...targets,
    build: targets.inputMode === "build" ? input.build : undefined,
    baseline: input.baseline,
    configPath: discovered?.path,
  };
}

export { resolveCliAuditOptions };
