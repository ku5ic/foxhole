import type { Browser, Page, Response } from "playwright";

import { RunnerError, formatErrorChain } from "../errors.js";
import { createBrowser, createPage, waitForPageReady } from "./browser.js";
import { disambiguateFindingIds } from "./finding-id.js";
import { BLOCKED_HEADER, startNetworkGuard } from "./network-guard.js";
import { runAxe } from "./axe.js";
import { runLighthouse } from "./lighthouse.js";
import type { LighthouseRunnerResult } from "./lighthouse.js";
import { runSemanticChecks } from "./semantic.js";
import { runBundleChecks } from "./bundle.js";
import type {
  CategorySummary,
  CheckCategory,
  Finding,
  PageResult,
  PerformanceMetrics,
  ThrottlingPreset,
} from "../types/index.js";

interface RunnerOptions {
  urls: string[];
  checks: CheckCategory[];
  quiet: boolean;
  throttling: ThrottlingPreset;
  concurrency: number;
  sandbox: boolean;
  // Route Chromium through the network guard, refusing private and link-local addresses.
  blockPrivateNetwork: boolean;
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

function buildErroredCategorySummary(category: CheckCategory, message: string): CategorySummary {
  return {
    category,
    status: "errored",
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
    categories: checks.map((c) => buildErroredCategorySummary(c, message)),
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

const enqueueLighthouse = createSerialQueue();

function runLighthouseQueued(
  url: string,
  cdpPort: number,
  throttling: ThrottlingPreset,
): Promise<LighthouseRunnerResult> {
  return enqueueLighthouse(() => runLighthouse(url, cdpPort, throttling));
}

interface PageContext {
  url: string;
  browser: Browser;
  page: Page;
  cdpPort: number;
  options: RunnerOptions;
}

const CHECK_RUNNERS: Record<CheckCategory, (context: PageContext) => Promise<CheckOutcome>> = {
  a11y: async ({ page, url }) => {
    const { findings } = await runAxe(page, url);
    return { findings };
  },
  perf: async ({ url, cdpPort, options }) => {
    const result = await runLighthouseQueued(url, cdpPort, options.throttling);
    return { findings: result.findings, metricsPatch: result.metrics };
  },
  semantic: async ({ page, url }) => {
    const { findings } = await runSemanticChecks(page, url);
    return { findings };
  },
  bundle: async ({ browser, url, options }) => {
    const bundlePage = await createPage(browser);
    try {
      const result = await runBundleChecks(bundlePage, url, options.quiet);
      return {
        findings: result.findings,
        metricsPatch: {
          bundle_size: result.bundle_size,
          framework_bundle_size: result.framework_bundle_size,
        },
      };
    } finally {
      await bundlePage.close();
    }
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

async function runChecks(
  context: PageContext,
): Promise<{ findings: Finding[]; metrics: PerformanceMetrics; errored: CategorySummary[] }> {
  const { options } = context;
  const findings: Finding[] = [];
  const errored: CategorySummary[] = [];
  let metrics = emptyMetrics();

  for (const category of CHECK_ORDER) {
    if (!options.checks.includes(category)) continue;
    log(`Running ${category} checks`, options.quiet);
    try {
      const result = await CHECK_RUNNERS[category](context);
      findings.push(...result.findings);
      metrics = { ...metrics, ...result.metricsPatch };
    } catch (error) {
      const msg = formatErrorChain(error);
      log(`${category} runner failed: ${msg}`, options.quiet);
      errored.push(buildErroredCategorySummary(category, msg));
    }
  }
  return { findings, metrics, errored };
}

async function auditInBrowser(
  url: string,
  options: RunnerOptions,
  proxyServer?: string,
): Promise<PageResult> {
  const startTime = Date.now();
  const { browser, server, cdpPort } = await createBrowser({
    sandbox: options.sandbox,
    ...(proxyServer !== undefined && { proxyServer }),
  });
  try {
    const page = await createPage(browser);
    if (options.checks.some((c) => c !== "bundle")) {
      await navigate(page, url);
    }
    const { findings, metrics, errored } = await runChecks({
      url,
      browser,
      page,
      cdpPort,
      options,
    });
    return {
      url,
      status: "ok",
      error: null,
      score: 0,
      categories: errored,
      findings,
      metrics,
      audited_at: new Date().toISOString(),
      duration_ms: Date.now() - startTime,
    };
  } finally {
    await browser.close();
    await server.close();
  }
}

async function auditGuarded(url: string, options: RunnerOptions): Promise<PageResult> {
  if (!options.blockPrivateNetwork) return auditInBrowser(url, options);
  const guard = await startNetworkGuard();
  try {
    return await auditInBrowser(url, options, guard.url);
  } finally {
    await guard.close();
  }
}

async function auditSinglePage(url: string, options: RunnerOptions): Promise<PageResult> {
  const pageStartTime = Date.now();
  log(`Auditing ${url}`, options.quiet);
  try {
    return await auditGuarded(url, options);
  } catch (error) {
    if (!(error instanceof RunnerError)) throw error;
    const msg = formatErrorChain(error);
    // Navigation failures always emit regardless of quiet.
    process.stderr.write(`[foxhole] failed ${url}: ${msg}\n`);
    return buildErroredPageResult(url, options.checks, msg, Date.now() - pageStartTime);
  }
}

// Runs fn on each URL with at most concurrency calls in flight simultaneously.
// Result order matches input order.
async function runWithConcurrency<T>(
  urls: string[],
  concurrency: number,
  fn: (url: string) => Promise<T>,
): Promise<T[]> {
  if (urls.length === 0) return [];
  const results = Array.from<T>({ length: urls.length });
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    while (nextIndex < urls.length) {
      const index = nextIndex++;
      const url = urls[index];
      if (url !== undefined) {
        results[index] = await fn(url);
      }
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), urls.length);
  await Promise.all(Array.from({ length: workerCount }, worker));
  return results;
}

async function runAudit(options: RunnerOptions): Promise<PageResult[]> {
  if (options.concurrency > 1 && options.checks.includes("perf")) {
    process.stderr.write(
      "[foxhole] warning: --concurrency > 1 with perf checks produces noisier Lighthouse scores\n",
    );
  }

  const pages = await runWithConcurrency(options.urls, options.concurrency, (url) =>
    auditSinglePage(url, options),
  );
  return disambiguateFindingIds(pages);
}

export { runAudit, emptyMetrics };
/**
@internal
*/
export { runWithConcurrency };
