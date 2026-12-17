import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildAuditReport } from "../../src/audit/index.js";
import { readAuditReport } from "../../src/audit/read-report.js";
import { runAudit } from "../../src/runner/index.js";
import { serveStaticBuild } from "../../src/server/static.js";
import { makeFinding, makePage, makeReport, okCategory } from "../helpers/reports.js";

vi.mock(import("../../src/runner/index.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  runAudit: vi.fn(),
}));

vi.mock("../../src/audit/read-report.js", () => ({
  readAuditReport: vi.fn(),
}));

vi.mock("../../src/server/static.js", () => ({
  serveStaticBuild: vi.fn(),
}));

const BASE_OPTIONS = {
  checks: ["a11y" as const],
  quiet: true,
  throttling: "none" as const,
  inputMode: "build" as const,
  concurrency: 1,
  perfRuns: 1,
  sourceMaps: "auto" as const,
  sandbox: true,
};

const close = vi.fn(() => Promise.resolve());

beforeEach(() => {
  vi.mocked(serveStaticBuild).mockResolvedValue({ url: "http://localhost:1234", close });
  vi.mocked(runAudit).mockResolvedValue([]);
});

describe("buildAuditReport with a build directory", () => {
  it("serves the build, resolves root-relative urls against it, and closes it", async () => {
    await buildAuditReport({
      ...BASE_OPTIONS,
      build: "./tests/fixtures/static",
      urls: ["/index.html", "/about.html", "https://external.example.com"],
    });

    expect(serveStaticBuild).toHaveBeenCalledWith("./tests/fixtures/static");
    expect(runAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: [
          "http://localhost:1234/index.html",
          "http://localhost:1234/about.html",
          "https://external.example.com/",
        ],
      }),
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes the server even when the audit throws", async () => {
    vi.mocked(runAudit).mockRejectedValue(new Error("audit blew up"));

    await expect(
      buildAuditReport({ ...BASE_OPTIONS, build: "./dist", urls: ["/index.html"] }),
    ).rejects.toThrow("audit blew up");
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not start a server without a build directory", async () => {
    await buildAuditReport({ ...BASE_OPTIONS, inputMode: "urls", urls: ["https://example.com"] });

    expect(serveStaticBuild).not.toHaveBeenCalled();
  });
});

describe("buildAuditReport passed", () => {
  it("is false when a requested check errored, threshold or not", async () => {
    vi.mocked(runAudit).mockResolvedValue([
      {
        url: "https://example.com/",
        status: "ok",
        error: null,
        score: 0,
        categories: [
          {
            category: "a11y",
            status: "errored",
            error: { message: "axe crashed" },
            score: 0,
            findings_count: 0,
            critical_count: 0,
            major_count: 0,
            minor_count: 0,
          },
        ],
        findings: [],
        metrics: {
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
        },
        audited_at: "2026-12-16T00:00:00.000Z",
        duration_ms: 0,
      },
    ]);

    const report = await buildAuditReport({
      ...BASE_OPTIONS,
      inputMode: "url",
      urls: ["https://example.com"],
    });

    expect(report.meta.passed).toBe(false);
  });
});

describe("buildAuditReport with a baseline", () => {
  const missingAlt = makeFinding({
    id: "img-alt-1",
    severity: "critical",
    url: "http://localhost:1234/index.html",
  });

  function auditAgainstBaseline(baselineUrl: string): ReturnType<typeof buildAuditReport> {
    vi.mocked(runAudit).mockResolvedValue([makePage([okCategory()], [missingAlt])]);
    const baselinePage = makePage([okCategory()], [{ ...missingAlt, url: baselineUrl }]);
    vi.mocked(readAuditReport).mockResolvedValue(makeReport([baselinePage]));
    return buildAuditReport({
      ...BASE_OPTIONS,
      inputMode: "urls",
      urls: ["https://example.com"],
      threshold: 90,
      baseline: "baseline.json",
    });
  }

  it("accepts a finding the baseline has on the same path, on any origin, and leaves it out of the score", async () => {
    const report = await auditAgainstBaseline("http://localhost:5678/index.html");

    expect(readAuditReport).toHaveBeenCalledWith("baseline.json");
    expect(report.pages[0]?.findings[0]?.accepted).toBe(true);
    expect(report.score).toBe(100);
    expect(report.meta.passed).toBe(true);
  });

  it("does not accept the same finding ID on another path", async () => {
    const report = await auditAgainstBaseline("http://localhost:5678/about.html");

    expect(report.pages[0]?.findings[0]?.accepted).toBe(false);
    expect(report.score).toBe(78);
    expect(report.meta.passed).toBe(false);
  });
});

describe("buildAuditReport with page actions", () => {
  const click = { action: "click" as const, selector: "#tab" };

  it("hands the runner each page's actions under the URL it audits", async () => {
    await buildAuditReport({
      ...BASE_OPTIONS,
      build: "./dist",
      urls: ["/index.html", "/about.html"],
      actions: { "/about.html": [click] },
    });

    expect(runAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        actions: new Map([["http://localhost:1234/about.html", [click]]]),
      }),
    );
  });

  it("rejects actions for a URL the run does not audit", async () => {
    await expect(
      buildAuditReport({
        ...BASE_OPTIONS,
        inputMode: "urls",
        urls: ["https://example.com/"],
        actions: { "https://example.com/other": [click] },
      }),
    ).rejects.toThrow('actions names "https://example.com/other", which is not in url or urls');
  });
});
