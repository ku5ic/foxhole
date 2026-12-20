import { runAudit } from "../runner/index.js";
import { sourceMapReport } from "../runner/log.js";
import type { RunnerLog } from "../runner/log.js";
import { pageKey } from "../runner/finding-id.js";
import { readAuditReport } from "./read-report.js";
import { scorePage, scoreReport } from "./score.js";
import { createSourceResolver } from "./source-location.js";
import type { ScorePageOptions } from "./score.js";
import { prioritizeFindings } from "./prioritize.js";
import { summarizeReport } from "./summarize.js";
import type { AuditSettings } from "../config/resolve-options.js";
import { validateUrl } from "../config/validate.js";
import { serveStaticBuild } from "../server/static.js";
import { readFoxholeVersion, readDependencyVersion } from "../version.js";
import type { AuditReport, Finding, InputMode, PageResult, RunMeta } from "../types/index.js";

type BuildAuditOptions = AuditSettings & {
  urls: string[];
  inputMode: InputMode;
  log: RunnerLog;
  // A local build directory to serve; root-relative urls ("/about.html") resolve against it.
  build?: string | undefined;
  // An earlier report's path; findings it has on the same page path are marked accepted.
  baseline?: string | undefined;
  // Called as each page finishes, with how many are done out of how many.
  onPageAudited?: ((done: number, total: number, url: string) => void) | undefined;
};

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

function buildRunMeta(
  options: BuildAuditOptions,
  run: { startTime: number; durationMs: number; pageCount: number; passed: boolean },
): RunMeta {
  return {
    foxhole_version: readFoxholeVersion(),
    node_version: process.version,
    platform: `${process.platform}-${process.arch}`,
    audited_at: new Date(run.startTime).toISOString(),
    input_mode: options.inputMode,
    checks_run: options.checks,
    page_count: run.pageCount,
    duration_ms: run.durationMs,
    threshold: options.threshold ?? null,
    passed: run.passed,
    concurrency: options.concurrency,
    perf_runs: options.perfRuns,
    perf_profile: options.throttling,
    source_maps: options.sourceMaps,
    exclude_framework: options.excludeFramework,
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
  };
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
      const steps = options.actions[target];
      const url = normalizedUrls[index];
      return steps === undefined || url === undefined ? [] : [[url, steps] as const];
    }),
  );
  const startTime = Date.now();

  const runnerPages = await runAudit({ ...options, urls: normalizedUrls, actions });
  const resolveSources = createSourceResolver(sourceMapReport(options.log, options.sourceMaps));
  const rawPages = await Promise.all(runnerPages.map((page) => resolveSources(page)));

  const scoreOptions: ScorePageOptions = {
    requestedChecks: options.checks,
    excludeFramework: options.excludeFramework,
  };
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
  const summary = summarizeReport(scoredPages, overallScore, passed, options.excludeFramework);

  return {
    version: 1,
    summary,
    score: overallScore,
    pages: scoredPages,
    prioritized_fixes: prioritizedFixes,
    meta: buildRunMeta(options, {
      startTime,
      durationMs,
      pageCount: normalizedUrls.length,
      passed,
    }),
  };
}

export { buildAuditReport, describeAuditErrors };
