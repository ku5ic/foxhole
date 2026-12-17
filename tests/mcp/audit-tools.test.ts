import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/audit/index.js", () => ({
  buildAuditReport: vi.fn(),
}));

vi.mock("../../src/config/discover.js", () => ({
  discoverConfig: vi.fn(),
}));

import { buildAuditReport } from "../../src/audit/index.js";
import { discoverConfig } from "../../src/config/discover.js";
import { runFullAuditTool } from "../../src/mcp/tools/run_full_audit.js";
import { runAccessibilityAuditTool } from "../../src/mcp/tools/run_accessibility_audit.js";
import { runPerformanceAuditTool } from "../../src/mcp/tools/run_performance_audit.js";
import { NO_PROGRESS } from "../helpers/mcp.js";
import { emptyMetrics } from "../../src/runner/index.js";
import type { AuditReport, PageResult } from "../../src/types/index.js";
import type { FoxholeConfig } from "../../src/config/schema.js";
import type { DiscoveredConfig } from "../../src/config/discover.js";

function makePage(url: string, error: { message: string } | null = null): PageResult {
  return {
    url,
    status: error === null ? "ok" : "errored",
    error,
    score: 100,
    categories: [],
    findings: [],
    metrics: emptyMetrics(),
    audited_at: "2026-06-01T00:00:00.000Z",
    duration_ms: 0,
  };
}

function makeReport(pages: PageResult[] = []): AuditReport {
  return {
    version: 1,
    summary: "test",
    score: 100,
    pages,
    prioritized_fixes: [],
    meta: {
      foxhole_version: "test",
      node_version: "test",
      platform: "test-arm64",
      audited_at: "2026-06-01T00:00:00.000Z",
      input_mode: "url",
      checks_run: [],
      page_count: 0,
      duration_ms: 0,
      threshold: null,
      passed: true,
      concurrency: 1,
      perf_runs: 1,
      exclude_framework: false,
      perf_profile: "none",
      source_maps: "auto",
      dependencies: { axe_core: "0.0.0", lighthouse: "0.0.0", playwright: "0.0.0" },
    },
  };
}

function makeDiscovered(overrides: Partial<FoxholeConfig> = {}): DiscoveredConfig {
  return {
    config: {
      checks: ["perf", "a11y", "semantic", "bundle"],
      output: "markdown",
      exclude_framework: false,
      ...overrides,
    },
    path: "/project/foxhole.config.json",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(discoverConfig).mockResolvedValue(undefined);
  vi.mocked(buildAuditReport).mockResolvedValue(makeReport());
});

// The handlers build their own stderr logger; the quiet test below checks what it shows.
const ANY_LOGGER: unknown = expect.any(Object);

describe("run_full_audit handler", () => {
  it("calls buildAuditReport with resolved url and returns report JSON", async () => {
    const result = await runFullAuditTool.handler({ url: "https://example.com" }, NO_PROGRESS);
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: ["https://example.com"],
        inputMode: "url",
        log: ANY_LOGGER,
      }),
    );
    expect(result.version).toBe(1);
  });

  it("passes a logger that hides progress and keeps warnings", async () => {
    await runFullAuditTool.handler({ url: "https://example.com" }, NO_PROGRESS);
    const log = vi.mocked(buildAuditReport).mock.calls[0]?.[0].log;
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    log?.progress("Auditing https://example.com");
    log?.warn("failed https://example.com: down");

    expect(stderr.mock.calls).toEqual([["[foxhole] failed https://example.com: down\n"]]);
  });

  it("uses config url when no url is provided in input", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ url: "https://config.com/" }));
    await runFullAuditTool.handler({}, NO_PROGRESS);
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://config.com/"] }),
    );
  });

  it("applies config threshold when not in input", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ threshold: 85 }));
    await runFullAuditTool.handler({ url: "https://example.com" }, NO_PROGRESS);
    expect(buildAuditReport).toHaveBeenCalledWith(expect.objectContaining({ threshold: 85 }));
  });

  it("passes the urls list with inputMode urls", async () => {
    await runFullAuditTool.handler({ urls: ["https://a.com", "https://b.com"] }, NO_PROGRESS);
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: ["https://a.com", "https://b.com"],
        inputMode: "urls",
      }),
    );
  });

  it("throws when no url is provided and no config is present", async () => {
    await expect(runFullAuditTool.handler({}, NO_PROGRESS)).rejects.toThrow();
  });
});

describe("run_accessibility_audit handler", () => {
  it("returns each page's status and error with its a11y findings", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(
      makeReport([
        makePage("https://example.com/ok"),
        makePage("https://example.com/down", { message: "Page answered with HTTP 503" }),
      ]),
    );
    const result = await runAccessibilityAuditTool.handler(
      { url: "https://example.com" },
      NO_PROGRESS,
    );
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: ["https://example.com"],
        checks: ["a11y"],
        log: ANY_LOGGER,
      }),
    );
    expect(result.pages.map((page) => [page.url, page.status, page.error])).toEqual([
      ["https://example.com/ok", "ok", null],
      ["https://example.com/down", "errored", { message: "Page answered with HTTP 503" }],
    ]);
  });

  it("uses config url when no url is provided in input", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ url: "https://config.com/" }));
    await runAccessibilityAuditTool.handler({}, NO_PROGRESS);
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://config.com/"], checks: ["a11y"] }),
    );
  });

  it("throws when no url is provided and no config is present", async () => {
    await expect(runAccessibilityAuditTool.handler({}, NO_PROGRESS)).rejects.toThrow();
  });
});

describe("run_performance_audit handler", () => {
  it("returns every page's categories, findings and metrics", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(
      makeReport([makePage("https://example.com/1"), makePage("https://example.com/2")]),
    );
    const result = await runPerformanceAuditTool.handler(
      { urls: ["https://example.com/1", "https://example.com/2"] },
      NO_PROGRESS,
    );
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: ["https://example.com/1", "https://example.com/2"],
        checks: ["perf"],
        log: ANY_LOGGER,
      }),
    );
    expect(result.pages.map((page) => page.url)).toEqual([
      "https://example.com/1",
      "https://example.com/2",
    ]);
    expect(result.pages[1]).toHaveProperty("metrics");
  });

  it("uses config url when no url is provided in input", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ url: "https://config.com/" }));
    await runPerformanceAuditTool.handler({}, NO_PROGRESS);
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://config.com/"], checks: ["perf"] }),
    );
  });

  it("passes excludeFramework from config to buildAuditReport", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ exclude_framework: true }));
    await runPerformanceAuditTool.handler({ url: "https://example.com" }, NO_PROGRESS);
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ excludeFramework: true }),
    );
  });

  it("throws when no url is provided and no config is present", async () => {
    await expect(runPerformanceAuditTool.handler({}, NO_PROGRESS)).rejects.toThrow();
  });
});
