import { describe, it, expect } from "vitest";

import { compareVerdict, diffReports } from "../../src/audit/diff.js";
import type { AuditReport, Finding, PageResult, RunDiff, Severity } from "../../src/types/index.js";
import { emptyMetrics } from "../../src/runner/empty-metrics.js";

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "test-finding",
    kind: null,
    accepted: false,
    category: "a11y",
    severity: "minor",
    effort: "low",
    rule_id: "a11y/test",
    title: "Test finding",
    description: "A test finding.",
    recommendation: "Fix it.",
    selector: null,
    wcag: null,
    impact: null,
    source: null,
    url: "https://example.com",
    ...overrides,
  };
}

function basePage(overrides: Partial<PageResult> = {}): PageResult {
  return {
    url: "https://example.com",
    status: "ok",
    error: null,
    score: 80,
    categories: [],
    findings: [],
    metrics: emptyMetrics(),
    audited_at: "2026-04-07T00:00:00.000Z",
    duration_ms: 0,
    ...overrides,
  };
}

function makeReport(overrides: Partial<AuditReport> = {}): AuditReport {
  return {
    version: 1,
    summary: "Test report.",
    score: 80,
    pages: [basePage()],
    prioritized_fixes: [],
    meta: {
      foxhole_version: "0.1.0",
      node_version: "v20.11.0",
      platform: "darwin-arm64",
      audited_at: "2026-04-07T00:00:00.000Z",
      input_mode: "url",
      checks_run: ["a11y"],
      page_count: 1,
      duration_ms: 1000,
      threshold: null,
      passed: true,
      concurrency: 1,
      perf_runs: 1,
      exclude_framework: false,
      perf_profile: "none",
      source_maps: "auto",
      dependencies: { axe_core: "0.0.0", lighthouse: "0.0.0", playwright: "0.0.0" },
    },
    ...overrides,
  };
}

describe("diffReports", () => {
  it("returns correct score_delta", () => {
    const before = makeReport({ score: 70 });
    const after = makeReport({ score: 85 });
    const diff = diffReports(before, after);
    expect(diff.score_delta).toBe(15);
  });

  it("identifies regressions (findings in after not in before)", () => {
    const before = makeReport();
    const after = makeReport({
      pages: [basePage({ findings: [makeFinding({ id: "new-issue" })] })],
    });

    const diff = diffReports(before, after);
    expect(diff.regressions).toHaveLength(1);
    expect(diff.regressions[0]?.id).toBe("new-issue");
  });

  it("identifies improvements (findings in before not in after)", () => {
    const before = makeReport({
      pages: [basePage({ findings: [makeFinding({ id: "fixed-issue" })] })],
    });
    const after = makeReport();

    const diff = diffReports(before, after);
    expect(diff.improvements).toHaveLength(1);
    expect(diff.improvements[0]?.id).toBe("fixed-issue");
  });

  it("identifies unchanged findings", () => {
    const shared = makeFinding({ id: "stable-issue" });
    const before = makeReport({ pages: [basePage({ findings: [shared] })] });
    const after = makeReport({ pages: [basePage({ findings: [shared] })] });

    const diff = diffReports(before, after);
    expect(diff.unchanged).toHaveLength(1);
    expect(diff.unchanged[0]?.id).toBe("stable-issue");
  });

  it("computes metrics_delta for fields where both values are non-null", () => {
    const before = makeReport({
      pages: [basePage({ metrics: { ...emptyMetrics(), lcp: 3000, fcp: 1500 } })],
    });
    const after = makeReport({
      pages: [basePage({ metrics: { ...emptyMetrics(), lcp: 2500, fcp: 1200 } })],
    });

    const diff = diffReports(before, after);
    expect(diff.metrics_delta.lcp).toBe(-500);
    expect(diff.metrics_delta.fcp).toBe(-300);
  });

  it("skips metrics_delta for fields where either value is null", () => {
    const before = makeReport({
      pages: [basePage({ metrics: { ...emptyMetrics(), lcp: 3000, cls: null } })],
    });
    const after = makeReport({
      pages: [basePage({ metrics: { ...emptyMetrics(), lcp: 2500, cls: 0.1 } })],
    });

    const diff = diffReports(before, after);
    expect(diff.metrics_delta.lcp).toBe(-500);
    expect(diff.metrics_delta.cls).toBeUndefined();
  });

  it("returns a non-empty summary string", () => {
    const before = makeReport({ score: 70 });
    const after = makeReport({ score: 85 });
    const diff = diffReports(before, after);
    expect(diff.summary.length).toBeGreaterThan(0);
    expect(diff.summary).toContain("+15");
  });

  it("is comparable when perf_profile and dependency major versions match", () => {
    const before = makeReport();
    const after = makeReport();
    const diff = diffReports(before, after);
    expect(diff.comparable).toBe(true);
    expect(diff.comparability_notes).toHaveLength(0);
  });

  it("is not comparable when perf_profile differs", () => {
    const before = makeReport();
    const after = makeReport({ meta: { ...makeReport().meta, perf_profile: "mobile" } });
    const diff = diffReports(before, after);
    expect(diff.comparable).toBe(false);
    expect(diff.comparability_notes).toHaveLength(1);
    expect(diff.comparability_notes[0]).toContain("none");
    expect(diff.comparability_notes[0]).toContain("mobile");
  });

  it("is not comparable when a dependency major version changes", () => {
    const before = makeReport({
      meta: {
        ...makeReport().meta,
        dependencies: { axe_core: "4.7.0", lighthouse: "10.0.0", playwright: "1.40.0" },
      },
    });
    const after = makeReport({
      meta: {
        ...makeReport().meta,
        dependencies: { axe_core: "5.0.0", lighthouse: "10.0.0", playwright: "1.40.0" },
      },
    });
    const diff = diffReports(before, after);
    expect(diff.comparable).toBe(false);
    expect(diff.comparability_notes).toHaveLength(1);
    expect(diff.comparability_notes[0]).toContain("axe_core");
    expect(diff.comparability_notes[0]).toContain("4");
    expect(diff.comparability_notes[0]).toContain("5");
  });

  it("accumulates multiple comparability notes", () => {
    const before = makeReport({
      meta: {
        ...makeReport().meta,
        perf_profile: "desktop",
        dependencies: { axe_core: "4.7.0", lighthouse: "10.0.0", playwright: "1.40.0" },
      },
    });
    const after = makeReport({
      meta: {
        ...makeReport().meta,
        perf_profile: "mobile",
        dependencies: { axe_core: "5.0.0", lighthouse: "10.0.0", playwright: "1.40.0" },
      },
    });
    const diff = diffReports(before, after);
    expect(diff.comparable).toBe(false);
    expect(diff.comparability_notes.length).toBeGreaterThanOrEqual(2);
  });

  it("remains comparable when only patch versions differ", () => {
    const before = makeReport({
      meta: {
        ...makeReport().meta,
        dependencies: { axe_core: "4.7.0", lighthouse: "10.0.1", playwright: "1.40.0" },
      },
    });
    const after = makeReport({
      meta: {
        ...makeReport().meta,
        dependencies: { axe_core: "4.8.0", lighthouse: "10.1.0", playwright: "1.41.0" },
      },
    });
    const diff = diffReports(before, after);
    expect(diff.comparable).toBe(true);
    expect(diff.comparability_notes).toHaveLength(0);
  });
});

describe("diffReports with errored pages and categories", () => {
  it("does not count an errored after page's old findings as resolved", () => {
    const before = makeReport({ pages: [basePage({ findings: [makeFinding({ id: "old" })] })] });
    const after = makeReport({
      pages: [basePage({ status: "errored", error: { message: "navigation failed" } })],
    });

    expect(diffReports(before, after).improvements).toHaveLength(0);
  });

  it("does not count findings of a category that errored on either side", () => {
    const erroredA11y = {
      category: "a11y" as const,
      status: "errored" as const,
      error: { message: "axe crashed" },
      score: 0,
      findings_count: 0,
      critical_count: 0,
      major_count: 0,
      minor_count: 0,
    };
    const before = makeReport({
      pages: [basePage({ categories: [erroredA11y] })],
    });
    const after = makeReport({
      pages: [basePage({ findings: [makeFinding({ id: "new", category: "a11y" })] })],
    });

    expect(diffReports(before, after).regressions).toHaveLength(0);
  });

  it("does not count findings of a check skipped on the after page as resolved", () => {
    const skippedPerf = {
      category: "perf" as const,
      status: "skipped" as const,
      error: { message: "perf is skipped on a page with config actions" },
      score: 0,
      findings_count: 0,
      critical_count: 0,
      major_count: 0,
      minor_count: 0,
    };
    const before = makeReport({
      pages: [basePage({ findings: [makeFinding({ id: "slow", category: "perf" })] })],
    });
    const after = makeReport({ pages: [basePage({ categories: [skippedPerf] })] });

    expect(diffReports(before, after).improvements).toHaveLength(0);
  });

  it("skips an errored page's findings when the two runs served it on different ports", () => {
    const before = makeReport({
      pages: [
        basePage({
          url: "http://127.0.0.1:51234/index.html",
          status: "errored",
          error: { message: "navigation failed" },
        }),
      ],
    });
    const url = "http://127.0.0.1:60123/index.html";
    const after = makeReport({ pages: [basePage({ url, findings: [makeFinding({ url })] })] });

    expect(diffReports(before, after).regressions).toHaveLength(0);
  });
});

describe("diffReports comparability", () => {
  it.each([
    ["checks_run", { checks_run: ["a11y", "perf"] as ("a11y" | "perf")[] }],
    ["exclude_framework", { exclude_framework: true }],
    ["input_mode", { input_mode: "urls" as const }],
  ])("marks runs with a different %s not comparable", (_field, metaChange) => {
    const before = makeReport();
    const after = makeReport({ meta: { ...before.meta, ...metaChange } });

    const diff = diffReports(before, after);

    expect(diff.comparable).toBe(false);
    expect(diff.comparability_notes.length).toBeGreaterThan(0);
  });

  it("keeps runs comparable when the same pages were served on different ports", () => {
    const before = makeReport({ pages: [basePage({ url: "http://127.0.0.1:51234/index.html" })] });
    const after = makeReport({ pages: [basePage({ url: "http://127.0.0.1:60123/index.html" })] });

    expect(diffReports(before, after).comparability_notes).toEqual([]);
  });

  it("marks runs from different foxhole major versions not comparable", () => {
    const before = makeReport();
    const after = makeReport({ meta: { ...before.meta, foxhole_version: "2.0.0" } });
    before.meta.foxhole_version = "1.0.8";

    const diff = diffReports(before, after);

    expect(diff.comparable).toBe(false);
    expect(diff.comparability_notes.join(" ")).toContain("foxhole");
  });

  it("marks runs over a different set of pages not comparable", () => {
    const before = makeReport();
    const after = makeReport({ pages: [basePage({ url: "https://example.com/other" })] });

    expect(diffReports(before, after).comparable).toBe(false);
  });
});

interface CompareCase {
  case: string;
  diff: Partial<RunDiff>;
  options: { threshold?: number; failOnNew?: Severity };
  verdict: "pass" | "fail";
}

function diffWith(overrides: Partial<RunDiff>): RunDiff {
  return { ...diffReports(makeReport(), makeReport()), ...overrides };
}

describe("compareVerdict", () => {
  it.each<CompareCase>([
    {
      case: "no threshold or severity floor",
      diff: { score_delta: -50 },
      options: {},
      verdict: "pass",
    },
    {
      case: "a delta below the threshold",
      diff: { score_delta: -3 },
      options: { threshold: -2 },
      verdict: "fail",
    },
    {
      case: "a delta at the threshold",
      diff: { score_delta: -2 },
      options: { threshold: -2 },
      verdict: "pass",
    },
    {
      case: "a new finding at the floor",
      diff: { regressions: [makeFinding({ severity: "major" })] },
      options: { failOnNew: "major" },
      verdict: "fail",
    },
    {
      case: "a new finding below the floor",
      diff: { regressions: [makeFinding({ severity: "major" })] },
      options: { failOnNew: "critical" },
      verdict: "pass",
    },
    {
      case: "a new finding the baseline accepted",
      diff: { regressions: [makeFinding({ severity: "critical", accepted: true })] },
      options: { failOnNew: "minor" },
      verdict: "pass",
    },
  ])("returns $verdict for $case", ({ diff, options, verdict }) => {
    expect(compareVerdict(diffWith(diff), options)).toBe(verdict);
  });
});
