import { runAudit } from "../runner/index.js";
import { scorePage, scoreReport } from "./score.js";
import type { ScorePageOptions } from "./score.js";
import { prioritizeFindings } from "./prioritize.js";
import { summarizeReport } from "./summarize.js";
import { validateUrl } from "../config/validate.js";
import { serveStaticBuild } from "../server/static.js";
import { readFoxholeVersion, readDependencyVersion } from "../version.js";
import type { AuditReport, CheckCategory, InputMode, ThrottlingPreset } from "../types/index.js";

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
}

async function buildAuditReport(options: BuildAuditOptions): Promise<AuditReport> {
  if (options.build === undefined) return auditUrls(options, options.urls);

  const server = await serveStaticBuild(options.build);
  try {
    const urls = options.urls.map((url) => (url.startsWith("/") ? `${server.url}${url}` : url));
    return await auditUrls(options, urls);
  } finally {
    await server.close();
  }
}

async function auditUrls(options: BuildAuditOptions, urls: string[]): Promise<AuditReport> {
  const normalizedUrls = urls.map((url) => validateUrl(url));
  const excludeFramework = options.excludeFramework ?? false;

  const startTime = Date.now();

  const rawPages = await runAudit({
    urls: normalizedUrls,
    checks: options.checks,
    quiet: options.quiet,
    throttling: options.throttling,
    concurrency: options.concurrency,
    sandbox: options.sandbox,
    blockPrivateNetwork: options.blockPrivateNetwork ?? false,
  });

  const scoreOptions: ScorePageOptions = { requestedChecks: options.checks, excludeFramework };
  const scoredPages = rawPages.map((page) => scorePage(page, scoreOptions));
  const overallScore = scoreReport(scoredPages);

  const allFindings = scoredPages.flatMap((page) => page.findings);
  const prioritizedFixes = prioritizeFindings(allFindings);

  const durationMs = Date.now() - startTime;
  // An all-errored run must never be passed regardless of threshold -- nothing was audited.
  const allPagesErrored =
    scoredPages.length > 0 && scoredPages.every((p) => p.status === "errored");
  let passed: boolean;
  if (allPagesErrored) {
    passed = false;
  } else if (options.threshold === undefined) {
    passed = true;
  } else {
    passed = overallScore >= options.threshold;
  }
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

export { buildAuditReport };
