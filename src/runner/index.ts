import type { Page, Response } from "playwright";

import { catalog } from "../catalog/index.js";
import { RunnerError, formatErrorChain } from "../errors.js";
import { createPage, runPageActions, waitForPageReady, waitForSelector } from "./browser.js";
import { disambiguateFindingIds } from "./finding-id.js";
import { BLOCKED_HEADER } from "./network-guard.js";
import { runAxe } from "./axe.js";
import { runLighthouseQueued } from "./lighthouse-queue.js";
import { runSemanticChecks } from "./semantic.js";
import { analyzeBundle, watchBundleResources } from "./bundle.js";
import type { BundleRunnerResult } from "./bundle.js";
import type { RunnerLog } from "./log.js";
import type { BrowserSession, PageContext, RunnerOptions } from "./options.js";
import { createSessionPool } from "./session-pool.js";
import { withTimeout } from "./timeout.js";
import type {
  CategorySummary,
  CategoryStatus,
  CheckCategory,
  Finding,
  PageAction,
  PageResult,
  PerformanceMetrics,
} from "../types/index.js";

interface CheckOutcome {
  findings: Finding[];
  metricsPatch?: Partial<PerformanceMetrics>;
}

interface CheckRunner {
  run: (context: PageContext) => Promise<CheckOutcome>;
  // Why the check cannot audit the state config actions leave, for a check that loads the page
  // itself.
  reloadsPage?: string;
}

function emptyMetrics(): PerformanceMetrics {
  return {
    lcp: null,
    fid: null,
    cls: null,
    fcp: null,
    ttfb: null,
    tbt: null,
    performance_score: null,
    accessibility_score: null,
    bundle_size: null,
    framework_bundle_size: null,
  };
}

// A requested check with no score: one that errored, or one skipped on this page, with why.
function buildUnscoredCategorySummary(
  category: CheckCategory,
  status: Exclude<CategoryStatus, "ok">,
  message: string,
): CategorySummary {
  return {
    category,
    status,
    error: { message },
    score: 0,
    findings_count: 0,
    critical_count: 0,
    major_count: 0,
    minor_count: 0,
  };
}

function buildErroredPageResult(
  url: string,
  checks: CheckCategory[],
  message: string,
  duration_ms: number,
): PageResult {
  return {
    url,
    status: "errored",
    error: { message },
    score: 0,
    categories: checks.map((c) => buildUnscoredCategorySummary(c, "errored", message)),
    findings: [],
    metrics: emptyMetrics(),
    audited_at: new Date().toISOString(),
    duration_ms,
  };
}

// How long each engine may run before its check errors, so one hung call cannot stall the page.
const AXE_TIMEOUT_MS = 60_000;
const SEMANTIC_TIMEOUT_MS = 30_000;
const BUNDLE_TIMEOUT_MS = 60_000;

// Lighthouse loads each page afresh, and its snapshot mode, which could audit the current state,
// scores no performance metric (Lighthouse 13), so perf does not run after actions.
const PERF_AFTER_ACTIONS =
  "Lighthouse loads the page itself, so it cannot measure the state the config actions leave";

const CHECK_RUNNERS: Record<CheckCategory, CheckRunner> = {
  a11y: {
    run: async ({ page, url }) => {
      const { findings } = await withTimeout(runAxe(page, url), AXE_TIMEOUT_MS, "axe-core");
      return { findings };
    },
  },
  perf: {
    run: async ({ url, cdpPort, options }) => {
      const result = await runLighthouseQueued(url, cdpPort, {
        throttling: options.throttling,
        runs: options.perfRuns,
        headers: options.headers,
      });
      return { findings: result.findings, metricsPatch: result.metrics };
    },
    reloadsPage: PERF_AFTER_ACTIONS,
  },
  semantic: {
    run: async ({ page, url }) => {
      const { findings } = await withTimeout(
        runSemanticChecks(page, url),
        SEMANTIC_TIMEOUT_MS,
        "Semantic checks",
      );
      return { findings };
    },
  },
  bundle: {
    run: async ({ page, url, bundleResources }) => {
      const analyze = async (): Promise<BundleRunnerResult> =>
        analyzeBundle(page, url, await bundleResources);
      const result = await withTimeout(analyze(), BUNDLE_TIMEOUT_MS, "Bundle analysis");
      return {
        findings: result.findings,
        metricsPatch: {
          bundle_size: result.bundle_size,
          framework_bundle_size: result.framework_bundle_size,
        },
      };
    },
  },
};

// Checks run in this order whatever order they were requested in.
const CHECK_ORDER: CheckCategory[] = ["a11y", "perf", "semantic", "bundle"];

// An error page's findings and scores describe the error page, so it is not audited.
const FIRST_HTTP_ERROR_STATUS = 400;

// Why a loaded document is not audited, or undefined when it can be.
function refusalReason(response: Response | null, page: Page): string | undefined {
  if (response?.headers()[BLOCKED_HEADER] !== undefined) {
    return `Navigation reached a private network address: ${page.url()}`;
  }
  const status = response?.status() ?? 0;
  return status >= FIRST_HTTP_ERROR_STATUS
    ? `Page answered with HTTP ${String(status)}`
    : undefined;
}

async function navigate(page: Page, url: string, log: RunnerLog): Promise<void> {
  let refusal: string | undefined;
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    refusal = refusalReason(response, page);
    if (refusal === undefined) await waitForPageReady(page, log);
  } catch (cause) {
    throw new RunnerError("Failed to navigate to page", cause);
  }
  if (refusal !== undefined) throw new RunnerError(refusal);
}

// A finding's rule_id is its catalog key, so a rule the catalog lacks shows here once per check.
function logCatalogGaps(findings: Finding[], log: RunnerLog): void {
  const missing = new Set(
    findings.map((finding) => finding.rule_id).filter((id) => catalog[id] === undefined),
  );
  for (const ruleId of missing) log.debug(`catalog gap: ruleId=${ruleId}`);
}

async function runChecks(
  context: PageContext,
): Promise<{ findings: Finding[]; metrics: PerformanceMetrics; unscored: CategorySummary[] }> {
  const { options } = context;
  const findings: Finding[] = [];
  const unscored: CategorySummary[] = [];
  let metrics = emptyMetrics();

  for (const category of CHECK_ORDER) {
    if (!options.checks.includes(category)) continue;
    const runner = CHECK_RUNNERS[category];
    if (runner.reloadsPage !== undefined && context.changedByActions) {
      unscored.push(buildUnscoredCategorySummary(category, "skipped", runner.reloadsPage));
      continue;
    }
    options.log.progress(`Running ${category} checks`);
    try {
      const result = await runner.run(context);
      logCatalogGaps(result.findings, options.log);
      findings.push(...result.findings);
      metrics = { ...metrics, ...result.metricsPatch };
    } catch (error) {
      const msg = formatErrorChain(error);
      options.log.progress(`${category} runner failed: ${msg}`);
      unscored.push(buildUnscoredCategorySummary(category, "errored", msg));
    }
  }
  return { findings, metrics, unscored };
}

// Brings a loaded page to the state its checks audit: the waitFor selector, then the config
// actions, after which the page settles again before axe sees it.
async function prepareState(
  page: Page,
  waitFor: string | undefined,
  actions: PageAction[],
  log: RunnerLog,
): Promise<void> {
  if (waitFor !== undefined) await waitForSelector(page, waitFor);
  if (actions.length === 0) return;
  await runPageActions(page, actions);
  await waitForPageReady(page, log);
}

async function auditPage(
  url: string,
  session: BrowserSession,
  options: RunnerOptions,
  startTime: number,
): Promise<PageResult> {
  const page = await createPage(session.browser, {
    origin: new URL(url).origin,
    headers: options.headers,
    storageState: options.storageState,
    timeoutMs: options.waitTimeout,
  });
  try {
    const stopBundleWatch = options.checks.includes("bundle")
      ? watchBundleResources(page, options.log)
      : undefined;
    await navigate(page, url, options.log);
    const bundleResources = stopBundleWatch?.() ?? Promise.resolve({ js: [], css: [], http: [] });
    const actions = options.actions.get(url) ?? [];
    await prepareState(page, options.waitFor, actions, options.log);
    const { findings, metrics, unscored } = await runChecks({
      url,
      page,
      cdpPort: session.cdpPort,
      options,
      bundleResources,
      changedByActions: actions.length > 0,
    });
    return {
      url,
      status: "ok",
      error: null,
      score: 0,
      categories: unscored,
      findings,
      metrics,
      audited_at: new Date().toISOString(),
      duration_ms: Date.now() - startTime,
    };
  } finally {
    await page.close();
  }
}

async function auditSinglePage(
  url: string,
  options: RunnerOptions,
  acquireSession: () => Promise<BrowserSession>,
): Promise<PageResult> {
  const pageStartTime = Date.now();
  options.log.progress(`Auditing ${url}`);
  try {
    return await auditPage(url, await acquireSession(), options, pageStartTime);
  } catch (error) {
    if (!(error instanceof RunnerError)) throw error;
    const msg = formatErrorChain(error);
    options.log.warn(`failed ${url}: ${msg}`);
    return buildErroredPageResult(url, options.checks, msg, Date.now() - pageStartTime);
  }
}

// Runs fn on each URL with at most concurrency calls in flight simultaneously, passing the index
// of the worker running it. Result order matches input order.
async function runWithConcurrency<T>(
  urls: string[],
  concurrency: number,
  fn: (url: string, worker: number) => Promise<T>,
): Promise<T[]> {
  if (urls.length === 0) return [];
  const results = Array.from<T>({ length: urls.length });
  let nextIndex = 0;

  const runWorker = async (worker: number): Promise<void> => {
    while (nextIndex < urls.length) {
      const index = nextIndex++;
      const url = urls[index];
      if (url !== undefined) {
        results[index] = await fn(url, worker);
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), urls.length);
  await Promise.all(Array.from({ length: workerCount }, (_, worker) => runWorker(worker)));
  return results;
}

async function runAudit(options: RunnerOptions): Promise<PageResult[]> {
  if (options.concurrency > 1 && options.checks.includes("perf")) {
    options.log.warn(
      "warning: --concurrency > 1 with perf checks produces noisier Lighthouse scores",
    );
  }

  const sessions = createSessionPool(options);
  let done = 0;
  try {
    const pages = await runWithConcurrency(
      options.urls,
      options.concurrency,
      async (url, worker) => {
        const page = await auditSinglePage(url, options, () => sessions.acquire(worker));
        done++;
        options.onPageAudited?.(done, options.urls.length, url);
        return page;
      },
    );
    return disambiguateFindingIds(pages);
  } finally {
    await sessions.closeAll();
  }
}

export { runAudit, emptyMetrics, CHECK_ORDER };
/**
@internal
*/
export { runWithConcurrency };
