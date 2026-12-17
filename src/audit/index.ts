import { runAudit } from "../runner/index.js";
import { pageKey } from "../runner/finding-id.js";
import { readAuditReport } from "./read-report.js";
import { scorePage, scoreReport } from "./score.js";
import type { ScorePageOptions } from "./score.js";
import { prioritizeFindings } from "./prioritize.js";
import { summarizeReport } from "./summarize.js";
import { DEFAULT_WAIT_TIMEOUT_MS } from "../config/defaults.js";
import { validateUrl } from "../config/validate.js";
import { serveStaticBuild } from "../server/static.js";
import { readFoxholeVersion, readDependencyVersion } from "../version.js";
import type {
  AuditReport,
  CheckCategory,
  Finding,
  InputMode,
  PageAction,
  PageResult,
  StorageState,
  ThrottlingPreset,
} from "../types/index.js";

interface BuildAuditOptions {
  urls: string[];
  checks: CheckCategory[];
  quiet: boolean;
  threshold?: number | undefined;
  throttling: ThrottlingPreset;
  inputMode: InputMode;
  concurrency: number;
  perfRuns: number;
  sourceMaps: "auto" | "on" | "off";
  excludeFramework?: boolean;
  sandbox: boolean;
  blockPrivateNetwork?: boolean;
  // A local build directory to serve; root-relative urls ("/about.html") resolve against it.
  build?: string | undefined;
  // Sent to each audited page's origin, and by Lighthouse to every host.
  headers?: Record<string, string> | undefined;
  storageState?: StorageState | undefined;
  // A selector each page must show before checks run, and the time allowed for navigation,
  // that wait, and each action.
  waitFor?: string | undefined;
  waitTimeout?: number | undefined;
  // Steps run on a page before its checks, keyed by the urls entry as written; a key naming no
  // audited target is unused.
  actions?: Record<string, PageAction[]> | undefined;
  // An earlier report's path; findings it has on the same page path are marked accepted.
  baseline?: string | undefined;
  // Called as each page finishes, with how many are done out of how many.
  onPageAudited?: ((done: number, total: number, url: string) => void) | undefined;
}

async function buildAuditReport(options: BuildAuditOptions): Promise<AuditReport> {
  // Read before auditing, so a bad baseline file fails in milliseconds, not after the run.
  const baseline =
    options.baseline === undefined ? undefined : await readAuditReport(options.baseline);
  if (options.build === undefined) return auditUrls(options, options.urls, baseline);

  const server = await serveStaticBuild(options.build);
  try {
    const urls = options.urls.map((url) => (url.startsWith("/") ? `${server.url}${url}` : url));
    return await auditUrls(options, urls, baseline);
  } finally {
    await server.close();
  }
}

// Pages that failed outright, and checks that errored on pages that loaded.
function countAuditErrors(pages: PageResult[]): { pages: number; checks: number } {
  return {
    pages: pages.filter((page) => page.status === "errored").length,
    checks: pages
      .filter((page) => page.status === "ok")
      .flatMap((page) => page.categories)
      .filter((category) => category.status === "errored").length,
  };
}

// What went unaudited, for the error a caller raises, or undefined when every page and check ran.
function describeAuditErrors(pages: PageResult[]): string | undefined {
  const errors = countAuditErrors(pages);
  const parts = [
    errors.pages > 0
      ? `${String(errors.pages)} of ${String(pages.length)} pages could not be audited`
      : "",
    errors.checks > 0 ? `${String(errors.checks)} checks errored` : "",
  ].filter((part) => part !== "");
  return parts.length === 0 ? undefined : `${parts.join(" and ")}; the report lists each error`;
}

// Path and query plus ID, so a baseline from a --build run on another port still matches.
function baselineKey(finding: Finding): string {
  return `${pageKey(finding.url)} ${finding.id}`;
}

function acceptBaselineFindings(pages: PageResult[], baseline: AuditReport): PageResult[] {
  const known = new Set(
    baseline.pages.flatMap((page) => page.findings.map((finding) => baselineKey(finding))),
  );
  return pages.map((page) => ({
    ...page,
    findings: page.findings.map((finding) => ({
      ...finding,
      accepted: known.has(baselineKey(finding)),
    })),
  }));
}

async function auditUrls(
  options: BuildAuditOptions,
  urls: string[],
  baseline: AuditReport | undefined,
): Promise<AuditReport> {
  const normalizedUrls = urls.map((url) => validateUrl(url));
  // urls is options.urls with build paths served, in the same order.
  const actions = new Map(
    options.urls.flatMap((target, index) => {
      const steps = options.actions?.[target];
      const url = normalizedUrls[index];
      return steps === undefined || url === undefined ? [] : [[url, steps] as const];
    }),
  );
  const excludeFramework = options.excludeFramework ?? false;

  const startTime = Date.now();

  const rawPages = await runAudit({
    urls: normalizedUrls,
    checks: options.checks,
    quiet: options.quiet,
    throttling: options.throttling,
    concurrency: options.concurrency,
    perfRuns: options.perfRuns,
    sandbox: options.sandbox,
    onPageAudited: options.onPageAudited,
    blockPrivateNetwork: options.blockPrivateNetwork ?? false,
    headers: options.headers ?? {},
    storageState: options.storageState,
    waitFor: options.waitFor,
    waitTimeout: options.waitTimeout ?? DEFAULT_WAIT_TIMEOUT_MS,
    actions,
  });

  const scoreOptions: ScorePageOptions = { requestedChecks: options.checks, excludeFramework };
  const pages = baseline === undefined ? rawPages : acceptBaselineFindings(rawPages, baseline);
  const scoredPages = pages.map((page) => scorePage(page, scoreOptions));
  const overallScore = scoreReport(scoredPages);

  const allFindings = scoredPages.flatMap((page) => page.findings);
  const prioritizedFixes = prioritizeFindings(allFindings);

  const durationMs = Date.now() - startTime;
  // A run with any errored page or check never passes, because part of it went unaudited.
  const errors = countAuditErrors(scoredPages);
  const passed =
    errors.pages === 0 &&
    errors.checks === 0 &&
    (options.threshold === undefined || overallScore >= options.threshold);
  const summary = summarizeReport(scoredPages, overallScore, passed, excludeFramework);

  return {
    version: 1,
    summary,
    score: overallScore,
    pages: scoredPages,
    prioritized_fixes: prioritizedFixes,
    meta: {
      foxhole_version: readFoxholeVersion(),
      node_version: process.version,
      platform: `${process.platform}-${process.arch}`,
      audited_at: new Date(startTime).toISOString(),
      input_mode: options.inputMode,
      checks_run: options.checks,
      page_count: normalizedUrls.length,
      duration_ms: durationMs,
      threshold: options.threshold ?? null,
      passed,
      concurrency: options.concurrency,
      perf_runs: options.perfRuns,
      perf_profile: options.throttling,
      source_maps: options.sourceMaps,
      exclude_framework: excludeFramework,
      run_id: null,
      // project_id: stable hash of the normalized target identity (host + pathname,
      // scheme and trailing slash normalized away). Reserved for the hosted tier.
      project_id: null,
      commit_sha: null,
      branch: null,
      dependencies: {
        axe_core: readDependencyVersion("axe-core"),
        lighthouse: readDependencyVersion("lighthouse"),
        playwright: readDependencyVersion("playwright"),
      },
    },
  };
}

export { buildAuditReport, describeAuditErrors };
