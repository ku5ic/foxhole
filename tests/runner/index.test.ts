import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Browser, BrowserServer, Page } from "playwright";

import { CHECK_ORDER } from "../../src/types/check-order.js";
import { runAudit, runWithConcurrency } from "../../src/runner/index.js";
import { checkCategorySchema } from "../../src/types/schema.js";
import { createBrowser, createPage } from "../../src/runner/browser.js";
import { runAxe } from "../../src/runner/axe.js";
import { emptyMetrics } from "../../src/runner/empty-metrics.js";
import { runLighthouse } from "../../src/runner/lighthouse.js";
import { runSemanticChecks } from "../../src/runner/semantic.js";
import { analyzeBundle } from "../../src/runner/bundle.js";
import type { CollectedResources } from "../../src/runner/bundle.js";
import type { PageAction } from "../../src/types/index.js";
import { RunnerError } from "../../src/errors.js";
import { stubLog } from "../helpers/log.js";
import { fake } from "../helpers/fake.js";
import { makeFinding } from "../helpers/reports.js";

vi.mock("../../src/runner/browser.js", () => ({
  createBrowser: vi.fn(),
  createPage: vi.fn(),
  waitForPageReady: vi.fn(() => Promise.resolve()),
}));

vi.mock("../../src/runner/axe.js", () => ({
  runAxe: vi.fn().mockResolvedValue({ findings: [] }),
}));

vi.mock("../../src/runner/lighthouse.js", async () => {
  const { emptyMetrics } = await import("../../src/runner/empty-metrics.js");
  return {
    runLighthouse: vi.fn().mockResolvedValue({
      metrics: emptyMetrics(),
      findings: [],
      agenticFindings: [],
      agenticErrors: [],
    }),
  };
});

vi.mock("../../src/runner/semantic.js", () => ({
  runSemanticChecks: vi.fn().mockResolvedValue({ findings: [] }),
}));

vi.mock("../../src/runner/bundle.js", () => ({
  watchBundleResources: vi.fn(
    (): (() => Promise<CollectedResources>) => (): Promise<CollectedResources> =>
      Promise.resolve({ js: [], css: [], http: [] }),
  ),
  analyzeBundle: vi.fn().mockResolvedValue({
    findings: [],
    bundle_size: null,
    framework_bundle_size: null,
  }),
}));

interface FakePage {
  goto: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  url: () => string;
}

interface FakeBrowser {
  close: ReturnType<typeof vi.fn>;
  isConnected: ReturnType<typeof vi.fn>;
}

interface FakeBrowserServer {
  wsEndpoint: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
}

// documentUrl is where the browser ended up, which a redirect can move off the audited URL.
function makeFakePage(documentUrl = "https://example.com/a"): FakePage {
  return {
    goto: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
    url: (): string => documentUrl,
  };
}

function makeFakeBrowser(): FakeBrowser {
  return {
    close: vi.fn(() => Promise.resolve()),
    isConnected: vi.fn(() => true),
  };
}

function makeFakeBrowserServer(): FakeBrowserServer {
  return {
    wsEndpoint: vi.fn(() => "ws://127.0.0.1:9222/devtools/browser/test"),
    close: vi.fn(() => Promise.resolve()),
  };
}

// What the mocked createBrowser resolves to, around the given fakes.
function launched({
  browser = makeFakeBrowser(),
  server = makeFakeBrowserServer(),
}: { browser?: FakeBrowser; server?: FakeBrowserServer } = {}): Awaited<
  ReturnType<typeof createBrowser>
> {
  return { browser: fake<Browser>(browser), server: fake<BrowserServer>(server), cdpPort: 9222 };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createPage).mockImplementation(() => Promise.resolve(fake<Page>(makeFakePage())));
});

// The options most runner cases leave at their defaults.
const RUNNER_DEFAULTS = {
  log: stubLog(),
  throttling: "none",
  concurrency: 1,
  perfRuns: 1,
  sandbox: true,
  blockPrivateNetwork: false,
  headers: {},
  storageState: undefined,
  waitFor: undefined,
  waitTimeout: 30_000,
  sourceMaps: "auto",
  actions: new Map<string, PageAction[]>(),
} as const;

describe("runAudit - source maps", () => {
  it.each([
    ["on", "warn"],
    ["auto", "debug"],
  ] as const)(
    "gives every page one map cache, reporting map failures in %s mode as %s",
    async (sourceMaps, level) => {
      vi.mocked(createBrowser).mockResolvedValue(launched());
      const log = stubLog();

      await runAudit({
        urls: ["https://example.com/a", "https://example.com/b"],
        checks: ["bundle"],
        ...RUNNER_DEFAULTS,
        log,
        sourceMaps,
      });
      const contexts = vi.mocked(analyzeBundle).mock.calls.map((call) => call[3]);
      contexts[0]?.report("map refused");

      expect(contexts).toHaveLength(2);
      expect(contexts[0]?.cache).toBe(contexts[1]?.cache);
      expect(log[level]).toHaveBeenCalledWith("map refused");
    },
  );
});

describe("runAudit - document on loopback", () => {
  it.each([
    ["stays on loopback", "http://127.0.0.1:5173/app", true],
    ["redirects off loopback", "https://login.example.com/", false],
  ])("records whether the audited document %s", async (_case, documentUrl, onLoopback) => {
    vi.mocked(createBrowser).mockResolvedValue(launched());
    vi.mocked(createPage).mockResolvedValueOnce(fake<Page>(makeFakePage(documentUrl)));

    const [result] = await runAudit({
      urls: ["http://127.0.0.1:5173/app"],
      checks: ["semantic"],
      ...RUNNER_DEFAULTS,
    });

    expect(result?.document_on_loopback).toBe(onLoopback);
  });
});

describe("runAudit - perf and agentic share Lighthouse", () => {
  const perfFinding = makeFinding({ id: "p", category: "perf", rule_id: "perf/x" });
  const agenticFinding = makeFinding({ id: "g", category: "agentic", rule_id: "agentic/x" });
  const lighthouseResult = {
    metrics: { ...emptyMetrics(), lcp: 100 },
    findings: [perfFinding],
    agenticFindings: [agenticFinding],
    agenticErrors: [],
  };
  const TREE_RULE = "agentic/agent-accessibility-tree";
  const treeFinding = makeFinding({ id: "t", category: "agentic", rule_id: TREE_RULE });

  beforeEach(() => {
    vi.mocked(createBrowser).mockResolvedValue(launched());
  });

  it("runs Lighthouse once for both and keeps every finding", async () => {
    vi.mocked(runLighthouse).mockResolvedValueOnce(lighthouseResult);

    const [page] = await runAudit({
      urls: ["https://example.com/a"],
      checks: ["perf", "agentic"],
      ...RUNNER_DEFAULTS,
      perfRuns: 3,
    });

    expect(runLighthouse).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runLighthouse).mock.calls[0]?.[2]).toMatchObject({
      checks: ["perf", "agentic"],
      runCount: 3,
    });
    expect(page?.findings.map((finding) => finding.rule_id)).toEqual(["perf/x", "agentic/x"]);
    expect(page?.metrics.lcp).toBe(100);
  });

  it("gives agentic alone one run and no performance metrics", async () => {
    vi.mocked(runLighthouse).mockResolvedValueOnce(lighthouseResult);

    const [page] = await runAudit({
      urls: ["https://example.com/a"],
      checks: ["agentic"],
      ...RUNNER_DEFAULTS,
      perfRuns: 3,
    });

    expect(vi.mocked(runLighthouse).mock.calls[0]?.[2]).toMatchObject({
      checks: ["agentic"],
      runCount: 1,
    });
    expect(page?.findings.map((finding) => finding.rule_id)).toEqual(["agentic/x"]);
    expect(page?.metrics).toEqual(emptyMetrics());
  });

  it.each([
    [["agentic"], ["agentic/agent-accessibility-tree", "agentic/llms-txt"]],
    [["a11y", "agentic"], ["agentic/llms-txt"]],
  ] as const)("with %j reports %j, since axe covers the tree's rules", async (checks, ruleIds) => {
    vi.mocked(runLighthouse).mockResolvedValueOnce({
      ...lighthouseResult,
      agenticFindings: ["agentic/agent-accessibility-tree", "agentic/llms-txt"].map((rule_id) =>
        makeFinding({ id: rule_id, category: "agentic", rule_id }),
      ),
    });

    const [page] = await runAudit({
      urls: ["https://example.com/a"],
      ...RUNNER_DEFAULTS,
      checks: [...checks],
    });

    expect(page?.findings.map((finding) => finding.rule_id)).toEqual(ruleIds);
  });

  it("keeps the tree finding when a11y errors, since axe then covers nothing", async () => {
    vi.mocked(runAxe).mockRejectedValueOnce(new RunnerError("axe broke"));
    vi.mocked(runLighthouse).mockResolvedValueOnce({
      ...lighthouseResult,
      agenticFindings: [treeFinding],
    });

    const [page] = await runAudit({
      urls: ["https://example.com/a"],
      ...RUNNER_DEFAULTS,
      checks: ["a11y", "agentic"],
    });

    expect(page?.findings.map((finding) => finding.rule_id)).toEqual([TREE_RULE]);
  });

  it("errors agentic, not perf, when Lighthouse could not run one of its audits", async () => {
    vi.mocked(runLighthouse).mockResolvedValueOnce({
      ...lighthouseResult,
      agenticErrors: [{ rule_id: "agentic/llms-txt", message: "gatherer failed" }],
    });

    const [page] = await runAudit({
      urls: ["https://example.com/a"],
      ...RUNNER_DEFAULTS,
      checks: ["perf", "agentic"],
    });

    expect(page?.categories).toMatchObject([
      {
        category: "agentic",
        status: "errored",
        error: { message: "Lighthouse could not run agentic/llms-txt: gatherer failed" },
      },
    ]);
    expect(page?.findings.map((finding) => finding.rule_id)).toEqual(["perf/x"]);
  });

  it("ignores a tree audit that could not run once axe has covered its rules", async () => {
    vi.mocked(runLighthouse).mockResolvedValueOnce({
      ...lighthouseResult,
      agenticErrors: [{ rule_id: TREE_RULE, message: "gatherer failed" }],
    });

    const [page] = await runAudit({
      urls: ["https://example.com/a"],
      ...RUNNER_DEFAULTS,
      checks: ["a11y", "agentic"],
    });

    expect(page?.categories).toEqual([]);
  });

  it.each([
    [["agentic"], true],
    [["perf", "a11y"], false],
  ] as const)("with %j launches the browser with WebMCP %s", async (checks, webMcp) => {
    await runAudit({ urls: ["https://example.com/a"], ...RUNNER_DEFAULTS, checks: [...checks] });

    expect(createBrowser).toHaveBeenCalledWith(expect.objectContaining({ webMcp }));
  });

  it("errors both when Lighthouse fails", async () => {
    vi.mocked(runLighthouse).mockRejectedValueOnce(new RunnerError("Lighthouse broke"));

    const [page] = await runAudit({
      urls: ["https://example.com/a"],
      checks: ["perf", "agentic"],
      ...RUNNER_DEFAULTS,
    });

    expect(page?.categories).toMatchObject([
      { category: "perf", status: "errored", error: { message: "Lighthouse broke" } },
      { category: "agentic", status: "errored", error: { message: "Lighthouse broke" } },
    ]);
  });
});

describe("runAudit - navigation failure", () => {
  it("emits an errored PageResult shaped per spec when browser creation fails", async () => {
    vi.mocked(createBrowser).mockRejectedValue(new RunnerError("Failed to launch browser"));

    const results = await runAudit({
      urls: ["https://example.com/a"],
      checks: ["a11y", "perf"],
      ...RUNNER_DEFAULTS,
    });

    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      url: "https://example.com/a",
      status: "errored",
      error: { message: "Failed to launch browser" },
      score: 0,
      findings: [],
    });
    expect(results[0]?.categories).toHaveLength(2);
    expect(results[0]?.categories.every((c) => c.status === "errored")).toBe(true);
    expect(results[0]?.categories[0]?.error).toEqual({
      message: "Failed to launch browser",
    });

    expect(RUNNER_DEFAULTS.log.warn).toHaveBeenCalledWith(
      "failed https://example.com/a: Failed to launch browser",
    );
  });

  it("continues to the next URL when one page throws", async () => {
    vi.mocked(createBrowser)
      .mockRejectedValueOnce(new RunnerError("Failed to launch browser"))
      .mockResolvedValueOnce(launched());

    const results = await runAudit({
      urls: ["https://example.com/a", "https://example.com/b"],
      checks: ["a11y"],
      ...RUNNER_DEFAULTS,
    });

    expect(results).toHaveLength(2);
    expect(results[0]?.status).toBe("errored");
    expect(results[0]?.url).toBe("https://example.com/a");
    expect(results[1]?.status).toBe("ok");
    expect(results[1]?.url).toBe("https://example.com/b");
  });

  it("returns one errored entry per URL when every page fails, without throwing", async () => {
    vi.mocked(createBrowser).mockRejectedValue(new RunnerError("Failed to launch browser"));

    const results = await runAudit({
      urls: ["a", "b", "c"],
      checks: ["semantic"],
      ...RUNNER_DEFAULTS,
    });

    expect(results).toHaveLength(3);
    expect(results.every((r) => r.status === "errored")).toBe(true);
  });

  it("propagates non-RunnerError so programming errors are not silently swallowed", async () => {
    vi.mocked(createBrowser).mockRejectedValue(new TypeError("not a runner error"));

    await expect(
      runAudit({
        urls: ["https://example.com/a"],
        checks: ["a11y"],
        ...RUNNER_DEFAULTS,
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

describe("runAudit - per-category error isolation", () => {
  beforeEach(() => {
    vi.mocked(createBrowser).mockResolvedValue(launched());
  });

  it("errors a page whose document answers with an HTTP error status", async () => {
    const page = makeFakePage();
    page.goto.mockResolvedValue({ status: () => 404, headers: () => ({}) });
    vi.mocked(createPage).mockResolvedValueOnce(fake<Page>(page));

    const results = await runAudit({
      urls: ["https://example.com/missing"],
      checks: ["a11y"],
      ...RUNNER_DEFAULTS,
    });

    expect(results[0]?.status).toBe("errored");
    expect(results[0]?.error?.message).toContain("HTTP 404");
    expect(runAxe).not.toHaveBeenCalled();
  });

  it("produces an errored category for the failed runner and keeps page status ok", async () => {
    vi.mocked(runAxe).mockRejectedValueOnce(new RunnerError("Failed to run axe-core"));

    const results = await runAudit({
      urls: ["https://example.com"],
      checks: ["a11y", "semantic"],
      ...RUNNER_DEFAULTS,
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.status).toBe("ok");

    const errored = results[0]?.categories.filter((c) => c.status === "errored");
    expect(errored).toHaveLength(1);
    expect(errored?.[0]?.category).toBe("a11y");
    expect(errored?.[0]?.error?.message).toBe("Failed to run axe-core");
  });

  it("successful runners still contribute findings when a sibling runner fails", async () => {
    vi.mocked(runAxe).mockRejectedValueOnce(new RunnerError("Failed to run axe-core"));
    vi.mocked(runSemanticChecks).mockResolvedValueOnce({
      findings: [
        makeFinding({
          id: "abcdef1234567890",
          category: "semantic",
          rule_id: "semantic/missing-h1",
          title: "Missing h1",
          description: "No h1 found.",
          recommendation: "Add an h1.",
        }),
      ],
    });

    const results = await runAudit({
      urls: ["https://example.com"],
      checks: ["a11y", "semantic"],
      ...RUNNER_DEFAULTS,
    });

    expect(results[0]?.findings).toHaveLength(1);
    expect(results[0]?.findings[0]?.category).toBe("semantic");
  });

  it("page status stays ok even when multiple runners fail", async () => {
    vi.mocked(runAxe).mockRejectedValueOnce(new RunnerError("axe failed"));
    vi.mocked(runSemanticChecks).mockRejectedValueOnce(new RunnerError("semantic failed"));

    const results = await runAudit({
      urls: ["https://example.com"],
      checks: ["a11y", "semantic"],
      ...RUNNER_DEFAULTS,
    });

    expect(results[0]?.status).toBe("ok");
    expect(results[0]?.categories.every((c) => c.status === "errored")).toBe(true);
    expect(results[0]?.categories).toHaveLength(2);
  });
});

describe("runAudit - duration_ms", () => {
  beforeEach(() => {
    vi.mocked(createBrowser).mockResolvedValue(launched());
  });

  it("populates duration_ms as a non-negative integer on a successful page", async () => {
    const results = await runAudit({
      urls: ["https://example.com"],
      checks: ["a11y"],
      ...RUNNER_DEFAULTS,
    });

    expect(results[0]?.duration_ms).toBeGreaterThanOrEqual(0);
    expect(Number.isSafeInteger(results[0]?.duration_ms)).toBe(true);
  });

  it("populates duration_ms on a navigation-failed page", async () => {
    vi.mocked(createBrowser).mockRejectedValueOnce(new RunnerError("Failed to launch browser"));

    const results = await runAudit({
      urls: ["https://example.com"],
      checks: ["a11y"],
      ...RUNNER_DEFAULTS,
    });

    expect(results[0]?.duration_ms).toBeGreaterThanOrEqual(0);
    expect(Number.isSafeInteger(results[0]?.duration_ms)).toBe(true);
  });
});

describe("runAudit - catalog gaps", () => {
  beforeEach(() => {
    vi.mocked(createBrowser).mockResolvedValue(launched());
  });

  it("logs one debug line per uncatalogued rule a check found", async () => {
    vi.mocked(runAxe).mockResolvedValueOnce({
      findings: [
        makeFinding({ id: "a", rule_id: "a11y/custom-unknown-rule" }),
        makeFinding({ id: "b", rule_id: "a11y/custom-unknown-rule" }),
        makeFinding({ id: "c", rule_id: "a11y/image-alt" }),
      ],
    });

    await runAudit({ urls: ["https://example.com"], checks: ["a11y"], ...RUNNER_DEFAULTS });

    expect(RUNNER_DEFAULTS.log.debug.mock.calls).toEqual([
      ["catalog gap: ruleId=a11y/custom-unknown-rule"],
    ]);
  });
});

describe("runAudit - perf-noise warning", () => {
  beforeEach(() => {
    vi.mocked(createBrowser).mockResolvedValue(launched());
  });

  it("emits the perf-noise warning when concurrency > 1 and perf is checked", async () => {
    await runAudit({
      urls: ["https://example.com/a", "https://example.com/b"],
      checks: ["perf", "a11y"],
      ...RUNNER_DEFAULTS,
      concurrency: 2,
    });

    expect(RUNNER_DEFAULTS.log.warn).toHaveBeenCalledWith(
      expect.stringContaining("--concurrency > 1 with perf checks"),
    );
  });

  it("does not emit the warning when concurrency is 1", async () => {
    await runAudit({
      urls: ["https://example.com"],
      checks: ["perf"],
      ...RUNNER_DEFAULTS,
    });

    expect(RUNNER_DEFAULTS.log.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("--concurrency > 1"),
    );
  });

  it("does not emit the warning when concurrency > 1 but perf is not checked", async () => {
    await runAudit({
      urls: ["https://example.com/a", "https://example.com/b"],
      checks: ["a11y"],
      ...RUNNER_DEFAULTS,
      concurrency: 2,
    });

    expect(RUNNER_DEFAULTS.log.warn).not.toHaveBeenCalledWith(
      expect.stringContaining("--concurrency > 1"),
    );
  });

  it("passes cdpPort from createBrowser to runLighthouse", async () => {
    await runAudit({
      urls: ["https://example.com"],
      checks: ["perf"],
      ...RUNNER_DEFAULTS,
      throttling: "desktop",
    });

    expect(vi.mocked(runLighthouse)).toHaveBeenCalledWith("https://example.com", 9222, {
      checks: ["perf"],
      throttling: "desktop",
      runCount: 1,
      extraHeaders: {},
    });
  });
});

describe("runAudit - one browser per worker", () => {
  const urls = ["https://example.com/1", "https://example.com/2", "https://example.com/3"];

  beforeEach(() => {
    vi.mocked(createBrowser).mockImplementation(() => Promise.resolve(launched()));
  });

  it("launches one browser for a worker's pages and closes it once", async () => {
    const browser = makeFakeBrowser();
    const server = makeFakeBrowserServer();
    vi.mocked(createBrowser).mockResolvedValue(launched({ browser, server }));

    await runAudit({ urls, checks: ["a11y"], ...RUNNER_DEFAULTS });

    expect(createBrowser).toHaveBeenCalledTimes(1);
    expect(browser.close).toHaveBeenCalledTimes(1);
    expect(server.close).toHaveBeenCalledTimes(1);
  });

  it("launches one browser per worker", async () => {
    await runAudit({ urls, checks: ["a11y"], ...RUNNER_DEFAULTS, concurrency: 2 });

    expect(createBrowser).toHaveBeenCalledTimes(2);
  });

  it("gives each page its own page and closes it", async () => {
    const pages = [makeFakePage(), makeFakePage(), makeFakePage()];
    for (const page of pages) vi.mocked(createPage).mockResolvedValueOnce(fake<Page>(page));

    const results = await runAudit({ urls, checks: ["a11y", "bundle"], ...RUNNER_DEFAULTS });

    expect(results.every((result) => result.categories.length === 0)).toBe(true);
    expect(createPage).toHaveBeenCalledTimes(3);
    for (const page of pages) {
      expect(page.goto).toHaveBeenCalledTimes(1);
      expect(page.close).toHaveBeenCalledTimes(1);
    }
  });

  it("relaunches the browser after it disconnects", async () => {
    const crashed = makeFakeBrowser();
    crashed.isConnected.mockReturnValue(false);
    vi.mocked(createBrowser).mockResolvedValueOnce(launched({ browser: crashed }));

    const results = await runAudit({
      urls: urls.slice(0, 2),
      checks: ["a11y"],
      ...RUNNER_DEFAULTS,
    });

    expect(createBrowser).toHaveBeenCalledTimes(2);
    expect(results.every((result) => result.status === "ok")).toBe(true);
  });
});

describe("runAudit - hung runners and failed cleanup", () => {
  beforeEach(() => {
    vi.mocked(createBrowser).mockImplementation(() => Promise.resolve(launched()));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("errors a check whose runner never settles and runs the next one", async () => {
    vi.useFakeTimers();
    vi.mocked(runAxe).mockReturnValueOnce(new Promise(() => undefined));

    const pending = runAudit({
      urls: ["https://example.com"],
      checks: ["a11y", "semantic"],
      ...RUNNER_DEFAULTS,
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const [page] = await pending;

    const a11y = page?.categories.find((c) => c.category === "a11y");
    expect(a11y?.status).toBe("errored");
    expect(a11y?.error?.message).toContain("did not finish");
    expect(runSemanticChecks).toHaveBeenCalledTimes(1);
  });

  it("frees the Lighthouse queue when one run never settles", async () => {
    vi.useFakeTimers();
    vi.mocked(runLighthouse).mockReturnValueOnce(new Promise(() => undefined));

    const pending = runAudit({
      urls: ["https://example.com/1", "https://example.com/2"],
      checks: ["perf"],
      ...RUNNER_DEFAULTS,
      concurrency: 2,
    });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const pages = await pending;

    expect(runLighthouse).toHaveBeenCalledTimes(2);
    expect(pages.map((p) => p.categories.length)).toEqual([1, 0]);
  });

  it("starts no Lighthouse run while a timed-out one is still going", async () => {
    vi.useFakeTimers();
    vi.mocked(runLighthouse).mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error("finished late"));
        }, 200_000);
      }),
    );

    const pending = runAudit({
      urls: ["https://example.com/1", "https://example.com/2"],
      checks: ["perf"],
      ...RUNNER_DEFAULTS,
      concurrency: 2,
    });
    await vi.advanceTimersByTimeAsync(190_000);

    expect(runLighthouse).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await pending;
  });

  it("closes the server and returns the results when browser.close throws", async () => {
    const browser = makeFakeBrowser();
    browser.close.mockRejectedValue(new Error("browser already gone"));
    const server = makeFakeBrowserServer();
    vi.mocked(createBrowser).mockResolvedValue(launched({ browser, server }));

    const pages = await runAudit({
      urls: ["https://example.com"],
      checks: ["a11y"],
      ...RUNNER_DEFAULTS,
    });

    expect(server.close).toHaveBeenCalledTimes(1);
    expect(pages[0]?.status).toBe("ok");
  });
});

describe("runWithConcurrency", () => {
  it("returns results in input order regardless of completion order", async () => {
    const delays = [30, 10, 20];
    const urls = ["a", "b", "c"];
    const results = await runWithConcurrency(urls, 3, async (url) => {
      const delay = delays[urls.indexOf(url)] ?? 0;
      await new Promise((resolve) => setTimeout(resolve, delay));
      return url;
    });
    expect(results).toEqual(["a", "b", "c"]);
  });

  it("limits in-flight work to the concurrency cap", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const urls = ["a", "b", "c", "d", "e"];

    await runWithConcurrency(urls, 2, async (url) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 10));
      inFlight--;
      return url;
    });

    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it("returns an empty array for an empty URL list", async () => {
    const results = await runWithConcurrency([], 3, (url) => Promise.resolve(url));
    expect(results).toEqual([]);
  });

  it("uses fewer workers than concurrency when there are fewer URLs", async () => {
    let peakInFlight = 0;
    let inFlight = 0;
    const urls = ["a"];

    await runWithConcurrency(urls, 5, (url) => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      inFlight--;
      return Promise.resolve(url);
    });

    expect(peakInFlight).toBe(1);
  });
});

function byName(left: string, right: string): number {
  return left.localeCompare(right);
}

describe("CHECK_ORDER", () => {
  it("lists every check category exactly once", () => {
    expect(CHECK_ORDER.toSorted(byName)).toEqual(checkCategorySchema.options.toSorted(byName));
  });
});
