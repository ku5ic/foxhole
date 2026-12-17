import fs from "node:fs/promises";

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { ConfigError } from "../../src/errors.js";
import { handleRun } from "../../src/cli/commands/run.js";
import { buildAuditReport } from "../../src/audit/index.js";
import { resolveSitemapTargets } from "../../src/config/sitemap.js";
import { emptyReport, makeFix } from "../helpers/reports.js";

vi.mock("../../src/config/sitemap.js", () => ({
  resolveSitemapTargets: vi.fn(),
}));

vi.mock(import("../../src/audit/index.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  buildAuditReport: vi.fn(),
}));

// Disable cwd config auto-discovery so these tests are not affected by a real foxhole.config.json.
vi.mock("node:fs/promises", () => ({
  default: {
    access: vi.fn().mockRejectedValue(Object.assign(new Error("ENOENT"), { code: "ENOENT" })),
    writeFile: vi.fn().mockResolvedValue(null),
    appendFile: vi.fn().mockResolvedValue(null),
  },
}));

beforeEach(() => {
  // CI runs these tests inside GitHub Actions; each test opts in to its outputs.
  vi.stubEnv("GITHUB_ACTIONS", "");
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("process.exit must not be called from handleRun");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("handleRun input validation", () => {
  it("throws ConfigError when no input flag is provided", async () => {
    const p = handleRun({});
    await expect(p).rejects.toThrow(ConfigError);
    await expect(p).rejects.toThrow("one of --url, --urls, or --build is required");
  });

  it("throws ConfigError when --url and --urls are both set", async () => {
    await expect(handleRun({ url: "https://a.com", urls: "https://b.com" })).rejects.toThrow(
      "--url and --urls are mutually exclusive",
    );
  });

  it("throws ConfigError when --build and --url are both set", async () => {
    await expect(handleRun({ build: "./dist", url: "https://a.com" })).rejects.toThrow(
      "--url and --build are mutually exclusive",
    );
  });

  it("throws ConfigError when --build is set without --urls", async () => {
    await expect(handleRun({ build: "./dist" })).rejects.toThrow("--build requires --urls");
  });

  it("reports a bad flag value before a missing target", async () => {
    await expect(handleRun({ build: "./dist", concurrency: "0" })).rejects.toThrow(
      "--concurrency must be a positive integer (got 0)",
    );
  });
});

describe("handleRun --build", () => {
  it("passes the build directory and the raw --urls to the audit layer", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({
      build: "./tests/fixtures/static",
      urls: "/index.html,/about.html,https://external.example.com",
    });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        build: "./tests/fixtures/static",
        urls: ["/index.html", "/about.html", "https://external.example.com"],
      }),
    );
  });

  it("passes no build directory when --build is not set", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ urls: "https://example.com" });

    expect(buildAuditReport).toHaveBeenCalledWith(expect.objectContaining({ build: undefined }));
  });
});

describe("handleRun --header", () => {
  it("passes the parsed headers to the audit layer", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com", header: ["x-auth: 1", "x-team: web"] });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ headers: { "x-auth": "1", "x-team": "web" } }),
    );
  });
});

describe("handleRun --sitemap", () => {
  it("audits the sitemap's URLs in sitemap mode, capped by --max-urls, and prints its notes", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());
    vi.mocked(resolveSitemapTargets).mockResolvedValue({
      urls: ["https://example.com/", "https://example.com/about"],
      notes: ["Dropped 1 sitemap URL on another origin."],
      inputMode: "sitemap",
    });
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await handleRun({ sitemap: "https://example.com/sitemap.xml", maxUrls: "2" });

    expect(resolveSitemapTargets).toHaveBeenCalledWith(
      expect.objectContaining({ sitemap: "https://example.com/sitemap.xml", maxUrls: 2 }),
    );
    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: ["https://example.com/", "https://example.com/about"],
        inputMode: "sitemap",
      }),
    );
    expect(stderr).toHaveBeenCalledWith("[foxhole] Dropped 1 sitemap URL on another origin.\n");
  });
});

describe("handleRun --baseline", () => {
  it("passes the baseline report path to the audit layer", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com", baseline: "baseline.json" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ baseline: "baseline.json" }),
    );
  });
});

describe("handleRun inputMode", () => {
  it("passes inputMode: 'build' to buildAuditReport when --build is set", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ build: "./dist", urls: "/index.html" });

    expect(buildAuditReport).toHaveBeenCalledWith(expect.objectContaining({ inputMode: "build" }));
  });

  it("passes inputMode: 'url' to buildAuditReport when --url is set", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com" });

    expect(buildAuditReport).toHaveBeenCalledWith(expect.objectContaining({ inputMode: "url" }));
  });

  it("passes inputMode: 'urls' to buildAuditReport when --urls is set without --build", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ urls: "https://example.com,https://example.com/about" });

    expect(buildAuditReport).toHaveBeenCalledWith(expect.objectContaining({ inputMode: "urls" }));
  });
});

describe("handleRun --throttling", () => {
  it("passes desktop throttling preset to buildAuditReport", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com", throttling: "desktop" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ throttling: "desktop" }),
    );
  });

  it("passes mobile throttling preset to buildAuditReport", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com", throttling: "mobile" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ throttling: "mobile" }),
    );
  });

  it("defaults to none when --throttling is not given", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com" });

    expect(buildAuditReport).toHaveBeenCalledWith(expect.objectContaining({ throttling: "none" }));
  });

  it("throws ConfigError for an invalid throttling preset", async () => {
    const p = handleRun({ url: "https://example.com", throttling: "turbo" });
    await expect(p).rejects.toThrow(ConfigError);
    await expect(p).rejects.toThrow("must be one of: desktop, mobile, none");
  });
});

describe("handleRun resolver validation", () => {
  it("throws ConfigError for an invalid --checks value", async () => {
    const p = handleRun({ url: "https://example.com", checks: "a11y,notacheck" });
    await expect(p).rejects.toThrow(ConfigError);
    await expect(p).rejects.toThrow("notacheck");
  });

  it("throws ConfigError naming the text of a non-numeric --threshold", async () => {
    const p = handleRun({ url: "https://example.com", threshold: "abc" });
    await expect(p).rejects.toThrow(ConfigError);
    await expect(p).rejects.toThrow('--threshold must be a number (got "abc")');
  });

  it("throws ConfigError for an out-of-range --threshold", async () => {
    await expect(handleRun({ url: "https://example.com", threshold: "150" })).rejects.toThrow(
      ConfigError,
    );
  });

  it("passes checks from --checks flag to buildAuditReport", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com", checks: "a11y,perf" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ checks: ["a11y", "perf"] }),
    );
  });
});

describe("handleRun exit code", () => {
  it("resolves to 0 when the audit passes", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport(true));

    await expect(handleRun({ url: "https://example.com" })).resolves.toBe(0);
  });

  it("resolves to 1 when the audit is below threshold", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport(false));

    await expect(handleRun({ url: "https://example.com" })).resolves.toBe(1);
  });
});

describe("handleRun partial runs", () => {
  it("writes the report, then fails with a RunnerError when one page errored", async () => {
    const okPage = {
      url: "https://example.com/a",
      status: "ok" as const,
      error: null,
      score: 100,
      categories: [],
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
      audited_at: "2026-04-07T00:00:00.000Z",
      duration_ms: 0,
    };
    const erroredPage = {
      ...okPage,
      url: "https://example.com/b",
      status: "errored" as const,
      error: { message: "navigation failed" },
    };
    vi.mocked(buildAuditReport).mockResolvedValue({
      ...emptyReport(false),
      pages: [okPage, erroredPage],
    });
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await expect(
      handleRun({ urls: "https://example.com/a,https://example.com/b" }),
    ).rejects.toThrow("1 of 2 pages");
    expect(write).toHaveBeenCalled();
  });
});

function reportWithFix(): ReturnType<typeof emptyReport> {
  return { ...emptyReport(), prioritized_fixes: [makeFix()] };
}

describe("handleRun in GitHub Actions", () => {
  it("writes annotations to stderr and the summary to the step summary file", async () => {
    vi.stubEnv("GITHUB_ACTIONS", "true");
    vi.stubEnv("GITHUB_STEP_SUMMARY", "/runner/summary.md");
    vi.mocked(buildAuditReport).mockResolvedValue(reportWithFix());
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await handleRun({ url: "https://example.com", output: "json" });

    expect(stderr).toHaveBeenCalledWith(
      expect.stringContaining("::error title=Images must have alternative text::"),
    );
    expect(stdout).not.toHaveBeenCalledWith(expect.stringContaining("::error"));
    expect(fs.appendFile).toHaveBeenCalledWith(
      "/runner/summary.md",
      expect.stringContaining("## Prioritized fixes"),
      "utf8",
    );
  });

  it("writes no annotations or summary outside GitHub Actions", async () => {
    vi.stubEnv("GITHUB_STEP_SUMMARY", "/runner/summary.md");
    vi.mocked(buildAuditReport).mockResolvedValue(reportWithFix());
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    await handleRun({ url: "https://example.com", output: "json" });

    expect(stderr).not.toHaveBeenCalledWith(expect.stringContaining("::error"));
    expect(fs.appendFile).not.toHaveBeenCalled();
  });
});
