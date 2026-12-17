import type { Browser, Page, Response } from "playwright";

import { RunnerError, formatErrorChain } from "../errors.js";
import {
  createBrowser,
  createPage,
  runPageActions,
  waitForPageReady,
  waitForSelector,
} from "./browser.js";
import { disambiguateFindingIds } from "./finding-id.js";
import { BLOCKED_HEADER, startNetworkGuard } from "./network-guard.js";
import { runAxe } from "./axe.js";
import { runLighthouse } from "./lighthouse.js";
import type { LighthouseRunnerResult } from "./lighthouse.js";
import { runSemanticChecks } from "./semantic.js";
import { analyzeBundle, watchBundleResources } from "./bundle.js";
import type { BundleRunnerResult, CollectedResources } from "./bundle.js";
import type {
  CategorySummary,
  CategoryStatus,
  CheckCategory,
  Finding,
  PageAction,
  PageResult,
  PerformanceMetrics,
  StorageState,
  ThrottlingPreset,
} from "../types/index.js";

interface RunnerOptions {
  urls: string[];
  checks: CheckCategory[];
  quiet: boolean;
  throttling: ThrottlingPreset;
  concurrency: number;
  // Lighthouse runs per page; the median run is reported.
  perfRuns: number;
  sandbox: boolean;
  // Route Chromium through the network guard, refusing private and link-local addresses.
  blockPrivateNetwork: boolean;
  // Sent to each audited page's origin; Lighthouse has no per-origin option and sends them to
  // every host.
  headers: Record<string, string>;
  storageState: StorageState | undefined;
  // A selector every page must show before checks run.
  waitFor: string | undefined;
  // For navigation, waitFor, and each action.
  waitTimeout: number;
  // Steps run before a page's checks, keyed by the URL audited.
  actions: Map<string, PageAction[]>;
  // Called as each page finishes, with how many are done out of how many.
  onPageAudited?: ((done: number, total: number, url: string) => void) | undefined;
}

interface CheckOutcome {
  findings: Finding[];
  metricsPatch?: Partial<PerformanceMetrics>;
}

function log(message: string, quiet: boolean): void {
  if (!quiet) {
    process.stderr.write(`[foxhole] ${message}\n`);
  }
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

// Lighthouse uses process-global performance.mark()/clearMarks() internally.
// Two concurrent Lighthouse runs in the same Node.js process stomp each other's
// named marks, producing "mark not found" errors. This queue serializes them.
async function settled(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch {
    // The task's own caller receives the rejection; the queue only waits for it.
  }
}

// Runs tasks one at a time, in call order. A failed task does not block the next.
function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const previous = tail;
    const run = (async (): Promise<T> => {
      await previous;
      return task();
    })();
    tail = settled(run);
    return run;
  };
}

// How long each engine may run before its check errors, so one hung call cannot stall the
// page, or with Lighthouse the queue every page shares. Lighthouse's allowance covers its own
// page load (45 s by default) plus a throttled run.
const AXE_TIMEOUT_MS = 60_000;
const LIGHTHOUSE_TIMEOUT_MS = 180_000;
const SEMANTIC_TIMEOUT_MS = 30_000;
const BUNDLE_TIMEOUT_MS = 60_000;

async function withTimeout<T>(work: Promise<T>, timeoutMs: number, engine: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new RunnerError(`${engine} did not finish within ${String(timeoutMs / 1000)} s`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const enqueueLighthouse = createSerialQueue();

// How much longer a run past its timeout holds the queue, unless it settles first: a slow run
// then never overlaps the next, while a hung one still frees the queue.
const LIGHTHOUSE_SLOT_GRACE_MS = 60_000;

// The timeout starts with the run, not the wait for a turn, and the caller gets its rejection on
// time; the queue slot waits for the run itself, up to the grace period. The run is boxed so the
// started promise resolves when it starts, not when it settles.
async function runLighthouseQueued(
  url: string,
  cdpPort: number,
  options: RunnerOptions,
): Promise<LighthouseRunnerResult> {
  const timeoutMs = LIGHTHOUSE_TIMEOUT_MS * options.perfRuns;
  const started = Promise.withResolvers<{ run: Promise<LighthouseRunnerResult> }>();
  void enqueueLighthouse(async () => {
    const run = runLighthouse(url, cdpPort, {
      throttling: options.throttling,
      runCount: options.perfRuns,
      extraHeaders: options.headers,
    });
    started.resolve({ run });
    await settled(withTimeout(run, timeoutMs + LIGHTHOUSE_SLOT_GRACE_MS, "Lighthouse"));
  });
  const { run } = await started.promise;
  return withTimeout(run, timeoutMs, "Lighthouse");
}

interface PageContext {
  url: string;
  page: Page;
  cdpPort: number;
  options: RunnerOptions;
  // What the page loaded, recorded during its one navigation; empty unless bundle runs.
  bundleResources: Promise<CollectedResources>;
  // Config actions changed the page after it loaded, a state Lighthouse cannot reach.
  changedByActions: boolean;
}

const CHECK_RUNNERS: Record<CheckCategory, (context: PageContext) => Promise<CheckOutcome>> = {
  a11y: async ({ page, url }) => {
    const { findings } = await withTimeout(runAxe(page, url), AXE_TIMEOUT_MS, "axe-core");
    return { findings };
  },
  perf: async ({ url, cdpPort, options }) => {
    const result = await runLighthouseQueued(url, cdpPort, options);
    return { findings: result.findings, metricsPatch: result.metrics };
  },
  semantic: async ({ page, url }) => {
    const { findings } = await withTimeout(
      runSemanticChecks(page, url),
      SEMANTIC_TIMEOUT_MS,
      "Semantic checks",
    );
    return { findings };
  },
  bundle: async ({ page, url, bundleResources }) => {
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

async function navigate(page: Page, url: string): Promise<void> {
  let refusal: string | undefined;
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded" });
    refusal = refusalReason(response, page);
    if (refusal === undefined) await waitForPageReady(page);
  } catch (cause) {
    throw new RunnerError("Failed to navigate to page", cause);
  }
  if (refusal !== undefined) throw new RunnerError(refusal);
}

// Lighthouse loads each page afresh, and its snapshot mode, which could audit the current state,
// scores no performance metric (Lighthouse 13), so perf does not run after actions.
const PERF_AFTER_ACTIONS =
  "Lighthouse loads the page itself, so it cannot measure the state the config actions leave";

async function runChecks(
  context: PageContext,
): Promise<{ findings: Finding[]; metrics: PerformanceMetrics; unscored: CategorySummary[] }> {
  const { options } = context;
  const findings: Finding[] = [];
  const unscored: CategorySummary[] = [];
  let metrics = emptyMetrics();

  for (const category of CHECK_ORDER) {
    if (!options.checks.includes(category)) continue;
    if (category === "perf" && context.changedByActions) {
      unscored.push(buildUnscoredCategorySummary(category, "skipped", PERF_AFTER_ACTIONS));
      continue;
    }
    log(`Running ${category} checks`, options.quiet);
    try {
      const result = await CHECK_RUNNERS[category](context);
      findings.push(...result.findings);
      metrics = { ...metrics, ...result.metricsPatch };
    } catch (error) {
      const msg = formatErrorChain(error);
      log(`${category} runner failed: ${msg}`, options.quiet);
      unscored.push(buildUnscoredCategorySummary(category, "errored", msg));
    }
  }
  return { findings, metrics, unscored };
}

interface BrowserSession {
  browser: Browser;
  cdpPort: number;
  close: () => Promise<void>;
}

// A Chromium for one worker, behind the network guard when private destinations are refused.
async function openSession(options: RunnerOptions): Promise<BrowserSession> {
  const guard = options.blockPrivateNetwork ? await startNetworkGuard() : undefined;
  try {
    const { browser, server, cdpPort } = await createBrowser({
      sandbox: options.sandbox,
      ...(guard !== undefined && { proxyServer: guard.url }),
      cookies: options.storageState?.cookies ?? [],
    });
    const close = async (): Promise<void> => {
      try {
        await browser.close();
      } finally {
        try {
          await server.close();
        } finally {
          await guard?.close();
        }
      }
    };
    return { browser, cdpPort, close };
  } catch (error) {
    await guard?.close();
    throw error;
  }
}

interface SessionPool {
  acquire: (worker: number) => Promise<BrowserSession>;
  closeAll: () => Promise<void>;
}

// A failed cleanup is reported and does not discard the pages already audited.
async function closeSession(session: BrowserSession): Promise<void> {
  try {
    await session.close();
  } catch (error) {
    process.stderr.write(`[foxhole] warning: browser cleanup failed: ${formatErrorChain(error)}\n`);
  }
}

// One browser per worker, reused for each of its pages and relaunched if it disconnects, so a
// crash on one page does not fail the worker's later pages.
function createSessionPool(options: RunnerOptions): SessionPool {
  const sessions = new Map<number, BrowserSession>();
  return {
    acquire: async (worker): Promise<BrowserSession> => {
      const current = sessions.get(worker);
      if (current?.browser.isConnected()) return current;
      sessions.delete(worker);
      if (current !== undefined) await closeSession(current);
      const session = await openSession(options);
      sessions.set(worker, session);
      return session;
    },
    closeAll: async (): Promise<void> => {
      await Promise.all(sessions.values().map(closeSession));
    },
  };
}

// Brings a loaded page to the state its checks audit: the waitFor selector, then the config
// actions, after which the page settles again before axe sees it.
async function prepareState(
  page: Page,
  waitFor: string | undefined,
  actions: PageAction[],
): Promise<void> {
  if (waitFor !== undefined) await waitForSelector(page, waitFor);
  if (actions.length === 0) return;
  await runPageActions(page, actions);
  await waitForPageReady(page);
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
      ? watchBundleResources(page, options.quiet)
      : undefined;
    await navigate(page, url);
    const bundleResources = stopBundleWatch?.() ?? Promise.resolve({ js: [], css: [], http: [] });
    const actions = options.actions.get(url) ?? [];
    await prepareState(page, options.waitFor, actions);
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
  log(`Auditing ${url}`, options.quiet);
  try {
    return await auditPage(url, await acquireSession(), options, pageStartTime);
  } catch (error) {
    if (!(error instanceof RunnerError)) throw error;
    const msg = formatErrorChain(error);
    // Navigation failures always emit regardless of quiet.
    process.stderr.write(`[foxhole] failed ${url}: ${msg}\n`);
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
    process.stderr.write(
      "[foxhole] warning: --concurrency > 1 with perf checks produces noisier Lighthouse scores\n",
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
