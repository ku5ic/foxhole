import type { Page, Response } from "playwright";

import { catalog } from "../catalog/index.js";
import { RunnerError, formatErrorChain } from "../errors.js";
import { createPage, runPageActions, waitForPageReady, waitForSelector } from "./browser.js";
import { disambiguateFindingIds } from "./finding-id.js";
import { BLOCKED_HEADER, isLoopbackHostname } from "./network-guard.js";
import { runAxe } from "./axe.js";
import { runLighthouseQueued } from "./lighthouse-queue.js";
import type { LighthouseRunnerResult } from "./lighthouse.js";
import { runSemanticChecks } from "./semantic.js";
import { analyzeBundle, watchBundleResources } from "./bundle.js";
import type { BundleRunnerResult, CollectedResources } from "./bundle.js";
import { sourceMapReport } from "./log.js";
import type { RunnerLog } from "./log.js";
import type { BrowserSession, PageContext, RunnerOptions } from "./options.js";
import { CHECK_ORDER } from "../types/check-order.js";
import { emptyMetrics } from "./empty-metrics.js";
import { buildUnscoredCategorySummary } from "./unscored-summary.js";
import { createSessionPool } from "./session-pool.js";
import type { SourceMapCache } from "./source-map.js";
import { withTimeout } from "./timeout.js";
import type {
  CategorySummary,
  CheckCategory,
  PageAction,
  PageResult,
  PerformanceMetrics,
  RunnerFinding,
  RunnerPageResult,
} from "../types/index.js";

interface CheckOutcome {
  findings: RunnerFinding[];
  metricsPatch?: Partial<PerformanceMetrics>;
}

interface CheckRunner {
  // completed holds the page's earlier checks that ran without an error.
  run: (context: PageContext, completed: ReadonlySet<CheckCategory>) => Promise<CheckOutcome>;
  // Why the check cannot audit the state config actions leave, for a check that loads the page
  // itself.
  reloadsPage?: string;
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
// scores no performance metric (Lighthouse 13), so its checks do not run after actions.
const LIGHTHOUSE_AFTER_ACTIONS =
  "Lighthouse loads the page itself, so it cannot measure the state the config actions leave";

// Lighthouse fails this audit on a list of axe rules, each of which a11y reports by itself.
const ACCESSIBILITY_TREE_RULE = "agentic/agent-accessibility-tree";

const CHECK_RUNNERS: Record<CheckCategory, CheckRunner> = {
  a11y: {
    run: async ({ page, url, options }) => {
      const { findings } = await withTimeout(
        runAxe(page, url, options.sourceMaps),
        AXE_TIMEOUT_MS,
        "axe-core",
      );
      return { findings };
    },
  },
  perf: {
    run: async ({ lighthouse }) => {
      const { findings, metrics } = await lighthouse();
      return { findings, metricsPatch: metrics };
    },
    reloadsPage: LIGHTHOUSE_AFTER_ACTIONS,
  },
  semantic: {
    run: async ({ page, url, options }) => {
      const { findings } = await withTimeout(
        runSemanticChecks(page, url, options.sourceMaps),
        SEMANTIC_TIMEOUT_MS,
        "Semantic checks",
      );
      return { findings };
    },
  },
  bundle: {
    run: async ({ page, url, bundleResources, sourceMaps }) => {
      const analyze = async (): Promise<BundleRunnerResult> =>
        analyzeBundle(page, url, await bundleResources, sourceMaps);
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
  agentic: {
    run: async ({ lighthouse }, completed) => {
      const { agenticFindings, agenticErrors } = await lighthouse();
      const isReported = ({ rule_id }: { rule_id: string }): boolean =>
        rule_id !== ACCESSIBILITY_TREE_RULE || !completed.has("a11y");
      const failed = agenticErrors.find((error) => isReported(error));
      if (failed !== undefined) {
        throw new RunnerError(`Lighthouse could not run ${failed.rule_id}: ${failed.message}`);
      }
      return { findings: agenticFindings.filter((finding) => isReported(finding)) };
    },
    reloadsPage: LIGHTHOUSE_AFTER_ACTIONS,
  },
};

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
function logCatalogGaps(findings: RunnerFinding[], log: RunnerLog): void {
  const missing = new Set(
    findings.map((finding) => finding.rule_id).filter((id) => catalog[id] === undefined),
  );
  for (const ruleId of missing) log.debug(`catalog gap: ruleId=${ruleId}`);
}

async function runChecks(context: PageContext): Promise<{
  findings: RunnerFinding[];
  metrics: PerformanceMetrics;
  unscored: CategorySummary[];
}> {
  const { options } = context;
  const findings: RunnerFinding[] = [];
  const unscored: CategorySummary[] = [];
  const completed = new Set<CheckCategory>();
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
      const result = await runner.run(context, completed);
      logCatalogGaps(result.findings, options.log);
      findings.push(...result.findings);
      metrics = { ...metrics, ...result.metricsPatch };
      completed.add(category);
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

interface LoadedPage {
  // What the page loaded, recorded during its one navigation.
  bundleResources: Promise<CollectedResources>;
  changedByActions: boolean;
  // Whether the document the checks read, which a redirect or an action may have moved off the
  // audited URL, is served from loopback.
  documentOnLoopback: boolean;
}

// Loads the page once, recording its resources for the bundle check, and brings it to the state
// its checks audit.
async function loadForChecks(page: Page, url: string, options: RunnerOptions): Promise<LoadedPage> {
  const stopBundleWatch = options.checks.includes("bundle")
    ? watchBundleResources(page, options.log, options.sourceMaps)
    : undefined;
  await navigate(page, url, options.log);
  const bundleResources = stopBundleWatch?.() ?? Promise.resolve({ js: [], css: [], http: [] });
  const actions = options.actions.get(url) ?? [];
  await prepareState(page, options.waitFor, actions, options.log);
  const documentUrl = page.url();
  return {
    bundleResources,
    changedByActions: actions.length > 0,
    documentOnLoopback:
      URL.canParse(documentUrl) && isLoopbackHostname(new URL(documentUrl).hostname),
  };
}

// The page being audited and when its audit started, including the wait for a browser session.
interface PageTarget {
  url: string;
  startTime: number;
}

// The repeated runs steady the performance metrics, so agentic alone takes one.
function sharedLighthouse(
  url: string,
  cdpPort: number,
  options: RunnerOptions,
): () => Promise<LighthouseRunnerResult> {
  const checks = (["perf", "agentic"] as const).filter((check) => options.checks.includes(check));
  let pending: Promise<LighthouseRunnerResult> | undefined;
  return () => {
    pending ??= runLighthouseQueued(url, cdpPort, {
      checks,
      throttling: options.throttling,
      runs: checks.includes("perf") ? options.perfRuns : 1,
      headers: options.headers,
    });
    return pending;
  };
}

async function auditPage(
  { url, startTime }: PageTarget,
  session: BrowserSession,
  options: RunnerOptions,
  mapCache: SourceMapCache,
): Promise<RunnerPageResult> {
  const setup = {
    origin: new URL(url).origin,
    headers: options.headers,
    storageState: options.storageState,
    timeoutMs: options.waitTimeout,
  };
  const page = await createPage(session.browser, setup);
  try {
    const { bundleResources, changedByActions, documentOnLoopback } = await loadForChecks(
      page,
      url,
      options,
    );
    const { findings, metrics, unscored } = await runChecks({
      url,
      page,
      lighthouse: sharedLighthouse(url, session.cdpPort, options),
      options,
      bundleResources,
      changedByActions,
      sourceMaps: {
        pageUrl: url,
        openPage: () => createPage(session.browser, setup),
        report: sourceMapReport(options.log, options.sourceMaps),
        cache: mapCache,
      },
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
      document_on_loopback: documentOnLoopback,
    };
  } finally {
    await page.close();
  }
}

async function auditSinglePage(
  url: string,
  options: RunnerOptions,
  acquireSession: () => Promise<BrowserSession>,
  mapCache: SourceMapCache,
): Promise<RunnerPageResult> {
  const startTime = Date.now();
  options.log.progress(`Auditing ${url}`);
  try {
    return await auditPage({ url, startTime }, await acquireSession(), options, mapCache);
  } catch (error) {
    if (!(error instanceof RunnerError)) throw error;
    const msg = formatErrorChain(error);
    options.log.warn(`failed ${url}: ${msg}`);
    return buildErroredPageResult(url, options.checks, msg, Date.now() - startTime);
  }
}

// Runs fn on each URL with at most concurrency calls in flight simultaneously, passing the index
// of the worker running it. Result order matches input order.
async function runWithConcurrency<T>(
  urls: string[],
  concurrency: number,
  fn: (url: string, worker: number) => Promise<T>,
): Promise<T[]> {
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

async function runAudit(options: RunnerOptions): Promise<RunnerPageResult[]> {
  if (options.concurrency > 1 && options.checks.includes("perf")) {
    options.log.warn(
      "warning: --concurrency > 1 with perf checks produces noisier Lighthouse scores",
    );
  }

  const sessions = createSessionPool(options);
  const mapCache: SourceMapCache = new Map();
  let done = 0;
  try {
    const pages = await runWithConcurrency(
      options.urls,
      options.concurrency,
      async (url, worker) => {
        const page = await auditSinglePage(url, options, () => sessions.acquire(worker), mapCache);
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

export { runAudit };
/**
@internal
*/
export { runWithConcurrency };
