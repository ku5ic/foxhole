import { resolveAuth } from "./auth.js";
import type { DiscoveredConfig } from "./discover.js";
import { resolveRunOptions, splitList } from "./resolve-options.js";
import type { AuditSettings } from "./resolve-options.js";
import { resolveTargets } from "./resolve-targets.js";
import { resolveSitemapTargets } from "./sitemap.js";
import { parseNumberFlag } from "./validate.js";
import type { InputMode } from "../types/index.js";

// The run command's flags, as Commander parses them. Numeric flags stay as typed.
interface CliAuditInput {
  url?: string;
  urls?: string;
  build?: string;
  sitemap?: string;
  maxUrls?: string;
  config?: string;
  checks?: string;
  output?: string;
  out?: string;
  threshold?: string;
  throttling?: string;
  concurrency?: string;
  perfRuns?: string;
  excludeFramework?: boolean;
  sandbox?: boolean;
  header?: string[];
  storageState?: string;
  waitFor?: string;
  waitTimeout?: string;
  baseline?: string;
  sourceMaps?: string;
}

type NumberFlag = "threshold" | "concurrency" | "perfRuns" | "waitTimeout" | "maxUrls";

type ParsedCliInput = Omit<CliAuditInput, NumberFlag> & Record<NumberFlag, number | undefined>;

function parseNumberFlags(input: CliAuditInput): ParsedCliInput {
  return {
    ...input,
    threshold: parseNumberFlag("--threshold", input.threshold),
    concurrency: parseNumberFlag("--concurrency", input.concurrency),
    perfRuns: parseNumberFlag("--perf-runs", input.perfRuns),
    waitTimeout: parseNumberFlag("--wait-timeout", input.waitTimeout),
    maxUrls: parseNumberFlag("--max-urls", input.maxUrls),
  };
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
  };

const CLI_TARGET_NAMES = { url: "--url", urls: "--urls", build: "--build" };

async function resolveCliTargets(
  input: ParsedCliInput,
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

// Flags win over the config file, and the config over the defaults. The caller finds the config,
// so it can say which one it used before resolution can fail.
async function resolveCliAuditOptions(
  input: CliAuditInput,
  discovered: DiscoveredConfig | undefined,
): Promise<ResolvedCliAudit> {
  const parsed = parseNumberFlags(input);
  // Settings before targets, so a bad flag value shows before a target error or a sitemap fetch.
  const settings = resolveRunOptions(parsed, discovered?.config);
  const targets = await resolveCliTargets(parsed, discovered);
  const auth = await resolveAuth(input, discovered);
  return {
    ...settings,
    ...auth,
    // The CLI audits what its user names, private addresses included.
    blockPrivateNetwork: false,
    ...targets,
    build: input.build,
    baseline: input.baseline,
  };
}

export { resolveCliAuditOptions };
export type { CliAuditInput };
