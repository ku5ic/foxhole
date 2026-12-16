import { describe, it, expect } from "vitest";

import { renderMarkdownReport } from "../../src/report/markdown.js";
import type { AuditReport, CategorySummary, Finding, PageResult } from "../../src/types/index.js";
import { emptyMetrics } from "../../src/runner/index.js";

function okCategory(overrides: Partial<CategorySummary> = {}): CategorySummary {
  return {
    category: "a11y",
    status: "ok",
    error: null,
    score: 92,
    findings_count: 1,
    critical_count: 0,
    major_count: 1,
    minor_count: 0,
    ...overrides,
  };
}

function erroredCategory(
  message: string,
  overrides: Partial<CategorySummary> = {},
): CategorySummary {
  return {
    category: "perf",
    status: "errored",
    error: { message },
    score: 0,
    findings_count: 0,
    critical_count: 0,
    major_count: 0,
    minor_count: 0,
    ...overrides,
  };
}

function skippedCategory(overrides: Partial<CategorySummary> = {}): CategorySummary {
  return {
    category: "perf",
    status: "skipped",
    error: null,
    score: 0,
    findings_count: 0,
    critical_count: 0,
    major_count: 0,
    minor_count: 0,
    ...overrides,
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "abc123",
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
    kind: null,
    url: "https://example.com",
    ...overrides,
  };
}

function makePage(categories: CategorySummary[], findings: Finding[] = []): PageResult {
  return {
    url: "https://example.com",
    status: "ok",
    error: null,
    score: 80,
    categories,
    findings,
    metrics: emptyMetrics(),
    audited_at: "2026-04-30T00:00:00.000Z",
    duration_ms: 0,
  };
}

function makeReport(pages: PageResult[]): AuditReport {
  return {
    version: 1,
    summary: "Test summary.",
    score: 80,
    pages,
    prioritized_fixes: [],
    meta: {
      foxhole_version: "test",
      node_version: "test",
      platform: "test-arm64",
      audited_at: "2026-04-30T00:00:00.000Z",
      input_mode: "url",
      checks_run: ["a11y"],
      page_count: 1,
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

describe("renderMarkdownReport categories table", () => {
  it("renders ok categories with their numeric score and counts", () => {
    const report = makeReport([makePage([okCategory()])]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("| Accessibility | 92 | 0 | 1 | 0 |");
  });

  it("renders errored categories with 'errored' in the score column and dashes elsewhere", () => {
    const report = makeReport([makePage([erroredCategory("Failed to launch browser")])]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("| Performance | errored | - | - | - |");
  });

  it("appends an Errors list with each errored category's message", () => {
    const report = makeReport([
      makePage([
        erroredCategory("Failed to launch browser", { category: "perf" }),
        erroredCategory("Failed to run axe-core", { category: "a11y" }),
      ]),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("**Errors:**");
    expect(output).toContain("- Performance: Failed to launch browser");
    expect(output).toContain("- Accessibility: Failed to run axe-core");
  });

  it("does not render the Errors list when all categories are ok", () => {
    const report = makeReport([makePage([okCategory()])]);

    const output = renderMarkdownReport(report);

    expect(output).not.toContain("**Errors:**");
  });

  it("omits skipped categories from the table", () => {
    const report = makeReport([
      makePage([
        okCategory({ category: "a11y", score: 90 }),
        skippedCategory({ category: "perf" }),
        skippedCategory({ category: "semantic" }),
        skippedCategory({ category: "bundle" }),
      ]),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("| Accessibility | 90 |");
    expect(output).not.toContain("| Performance |");
    expect(output).not.toContain("| Semantic HTML |");
    expect(output).not.toContain("| Bundle |");
  });

  it("renders no categories section when all categories are skipped", () => {
    const report = makeReport([
      makePage([
        skippedCategory({ category: "a11y" }),
        skippedCategory({ category: "perf" }),
        skippedCategory({ category: "semantic" }),
        skippedCategory({ category: "bundle" }),
      ]),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).not.toContain("## Categories");
  });

  it("renders errored categories while still omitting skipped ones", () => {
    const report = makeReport([
      makePage([
        erroredCategory("axe crashed", { category: "a11y" }),
        skippedCategory({ category: "perf" }),
        skippedCategory({ category: "semantic" }),
        skippedCategory({ category: "bundle" }),
      ]),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("| Accessibility | errored |");
    expect(output).not.toContain("| Performance |");
  });
});

describe("renderMarkdownReport score section", () => {
  it("omits Pass/Fail label when threshold is null (E2)", () => {
    const report = makeReport([makePage([okCategory()])]);
    // makeReport sets threshold: null
    const output = renderMarkdownReport(report);
    expect(output).toContain("**80 / 100**");
    expect(output).not.toContain("Pass");
    expect(output).not.toContain("Fail");
  });

  it("shows 'Pass' when threshold is set and passed=true", () => {
    const report: AuditReport = {
      ...makeReport([makePage([okCategory()])]),
      meta: {
        ...makeReport([makePage([okCategory()])]).meta,
        threshold: 70,
        passed: true,
      },
    };
    const output = renderMarkdownReport(report);
    expect(output).toContain("Pass");
  });

  it("shows 'Below threshold' when threshold is set and passed=false", () => {
    const report: AuditReport = {
      ...makeReport([makePage([okCategory()])]),
      meta: {
        ...makeReport([makePage([okCategory()])]).meta,
        threshold: 90,
        passed: false,
      },
    };
    const output = renderMarkdownReport(report);
    expect(output).toContain("Below threshold (90)");
  });

  it("renders Lighthouse performance score when perf ran and score is non-null (E5)", () => {
    const pageWithPerf: PageResult = {
      ...makePage([okCategory()]),
      metrics: {
        ...emptyMetrics(),
        performance_score: 73,
      },
    };
    const report: AuditReport = {
      ...makeReport([pageWithPerf]),
      meta: {
        ...makeReport([pageWithPerf]).meta,
        checks_run: ["perf"],
      },
    };
    const output = renderMarkdownReport(report);
    expect(output).toContain("Lighthouse performance score: 73");
  });

  it("omits Lighthouse score line when performance_score is null", () => {
    const report: AuditReport = {
      ...makeReport([makePage([okCategory()])]),
      meta: {
        ...makeReport([makePage([okCategory()])]).meta,
        checks_run: ["perf"],
      },
    };
    const output = renderMarkdownReport(report);
    expect(output).not.toContain("Lighthouse performance score");
  });
});

describe("renderMarkdownReport metrics section", () => {
  it("renders FID when non-null (E1)", () => {
    const pageWithMetrics: PageResult = {
      ...makePage([okCategory()]),
      metrics: {
        ...emptyMetrics(),
        fid: 110,
      },
    };
    const report: AuditReport = {
      ...makeReport([pageWithMetrics]),
      meta: {
        ...makeReport([pageWithMetrics]).meta,
        checks_run: ["perf"],
      },
    };
    const output = renderMarkdownReport(report);
    expect(output).toContain("| Max Potential FID | 110ms |");
  });

  it("omits FID row when null", () => {
    const pageWithMetrics: PageResult = {
      ...makePage([okCategory()]),
      metrics: { ...emptyMetrics(), lcp: 2000 },
    };
    const report: AuditReport = {
      ...makeReport([pageWithMetrics]),
      meta: {
        ...makeReport([pageWithMetrics]).meta,
        checks_run: ["perf"],
      },
    };
    const output = renderMarkdownReport(report);
    expect(output).not.toContain("FID");
  });

  it("rounds lab timings to whole milliseconds", () => {
    const report = makeReport([
      { ...makePage([okCategory()]), metrics: { ...emptyMetrics(), lcp: 20.822 } },
    ]);
    report.meta.checks_run = ["perf"];

    expect(renderMarkdownReport(report)).toContain("| LCP | 21ms |");
  });

  it("shows each page's metrics under its URL", () => {
    const pages = [
      {
        ...makePage([okCategory()]),
        url: "https://example.com/a",
        metrics: { ...emptyMetrics(), lcp: 1000 },
      },
      {
        ...makePage([okCategory()]),
        url: "https://example.com/b",
        metrics: { ...emptyMetrics(), lcp: 2000 },
      },
    ];
    const report = makeReport(pages);
    report.meta.checks_run = ["perf"];

    const output = renderMarkdownReport(report);
    const metrics = output.slice(output.indexOf("## Performance metrics"));

    expect(metrics).toMatch(/### https:\/\/example\.com\/a[\s\S]*\| LCP \| 1,000ms \|/);
    expect(metrics).toMatch(/### https:\/\/example\.com\/b[\s\S]*\| LCP \| 2,000ms \|/);
  });
});

describe("renderMarkdownReport - what to do", () => {
  it("prints each fix's recommendation", () => {
    const report = makeReport([makePage([okCategory()])]);
    report.prioritized_fixes = [
      {
        rank: 1,
        finding_ids: ["abc123"],
        rule_id: "a11y/image-alt",
        title: "Images must have alternative text",
        description: "1 minor accessibility finding that should be addressed.",
        recommendation: "Add a descriptive alt attribute to each image.",
        effort: "low",
        severity: "minor",
        category: "a11y",
        pages_affected: ["https://example.com"],
      },
    ];

    expect(renderMarkdownReport(report)).toContain(
      "**Fix:** Add a descriptive alt attribute to each image.",
    );
  });

  it("names the page of each finding", () => {
    const finding = makeFinding({ url: "https://example.com/pricing" });
    const report = makeReport([makePage([okCategory()], [finding])]);

    expect(renderMarkdownReport(report)).toContain("**Page:** https://example.com/pricing");
  });
});

describe("renderMarkdownReport findings - backtick sanitization (E4)", () => {
  it("escapes backticks in finding titles", () => {
    const finding = makeFinding({ title: "Use `alt` attribute" });
    const report = makeReport([makePage([okCategory()], [finding])]);
    const output = renderMarkdownReport(report);
    // Backtick must be escaped so it doesn't break markdown inline code in a heading
    expect(output).toContain("\\`alt\\`");
    expect(output).not.toMatch(/#### \[Minor\] Use `alt`/);
  });

  it("escapes backticks in finding recommendations", () => {
    const finding = makeFinding({ recommendation: 'Add `alt=""` to decorative images.' });
    const report = makeReport([makePage([okCategory()], [finding])]);
    const output = renderMarkdownReport(report);
    // Backticks escaped; regular quotes left as-is.
    expect(output).toContain('\\`alt=""\\`');
  });
});

describe("renderMarkdownReport findings - source location", () => {
  it("renders no source line when source is null", () => {
    const report = makeReport([makePage([okCategory()], [makeFinding({ source: null })])]);

    const output = renderMarkdownReport(report);

    expect(output).not.toContain("**Source:**");
  });

  it("renders source file, line, and column when source is non-null", () => {
    const finding = makeFinding({
      source: { file: "src/components/Button.tsx", line: 42, column: 8, snippet: null },
    });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("**Source:** src/components/Button.tsx:42:8");
  });
});

describe("renderMarkdownReport - multi-page title", () => {
  it("lists all page URLs as a bullet list when more than one page is audited", () => {
    const pages = [
      { ...makePage([okCategory()]), url: "https://example.com/" },
      { ...makePage([okCategory()]), url: "https://example.com/about" },
    ];
    const report = makeReport(pages);

    const output = renderMarkdownReport(report);

    expect(output).toContain("**Pages audited (2):**");
    expect(output).toContain("- https://example.com/");
    expect(output).toContain("- https://example.com/about");
    expect(output).not.toContain("**URL:**");
  });

  it("keeps the single-URL line for a one-page report", () => {
    const report = makeReport([makePage([okCategory()])]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("**URL:** https://example.com");
    expect(output).not.toContain("**Pages audited");
  });
});

describe("renderMarkdownReport - multi-page categories", () => {
  it("renders a Results by page section with a subsection per URL", () => {
    const pages = [
      {
        ...makePage([okCategory({ category: "a11y", score: 95 })]),
        url: "https://example.com/",
        score: 95,
      },
      {
        ...makePage([okCategory({ category: "bundle", score: 70 })]),
        url: "https://example.com/about",
        score: 70,
      },
    ];
    const report = makeReport(pages);

    const output = renderMarkdownReport(report);

    expect(output).toContain("## Results by page");
    expect(output).toContain("### https://example.com/ - score 95");
    expect(output).toContain("### https://example.com/about - score 70");
    expect(output).not.toContain("## Categories");
  });

  it("shows each page's category rows under its own heading", () => {
    const pages = [
      {
        ...makePage([
          okCategory({ category: "a11y", score: 100 }),
          erroredCategory("Lighthouse failed", { category: "perf" }),
        ]),
        url: "https://example.com/",
        score: 80,
      },
      {
        ...makePage([okCategory({ category: "a11y", score: 88 })]),
        url: "https://example.com/contact",
        score: 88,
      },
    ];
    const report = makeReport(pages);

    const output = renderMarkdownReport(report);

    expect(output).toContain("### https://example.com/ - score 80");
    expect(output).toContain("| Accessibility | 100 |");
    expect(output).toContain("| Performance | errored |");
    expect(output).toContain("### https://example.com/contact - score 88");
    expect(output).toContain("| Accessibility | 88 |");
  });

  it("still renders the flat Categories section for a single-page report", () => {
    const report = makeReport([makePage([okCategory()])]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("## Categories");
    expect(output).not.toContain("## Results by page");
  });
});

describe("renderMarkdownReport findings - framework kind annotation", () => {
  it("appends (framework) to the heading for a framework-kind finding", () => {
    const finding = makeFinding({
      category: "bundle",
      rule_id: "bundle/large-javascript-chunk",
      title: "Single JavaScript resource exceeds 200 KB",
      kind: "framework",
    });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("[Minor] Single JavaScript resource exceeds 200 KB (framework)");
  });

  it("does not append a tag for an application-kind finding", () => {
    const finding = makeFinding({
      category: "bundle",
      rule_id: "bundle/large-javascript-chunk",
      title: "Single JavaScript resource exceeds 200 KB",
      kind: "application",
    });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const output = renderMarkdownReport(report);

    expect(output).not.toContain("(framework)");
    expect(output).not.toContain("(application)");
  });

  it("does not append a tag for a null-kind finding", () => {
    const finding = makeFinding({
      title: "Test finding",
      kind: null,
    });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const output = renderMarkdownReport(report);

    expect(output).not.toContain("(framework)");
    expect(output).not.toContain("(application)");
  });
});

describe("renderMarkdownReport escaping", () => {
  const payload = "<img src=x onerror=alert(1)> [click](https://evil.example)";

  it("escapes HTML and link syntax in finding text", () => {
    const report = makeReport([
      makePage([okCategory()], [makeFinding({ title: payload, description: payload })]),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).not.toMatch(/(?<!\\)<img/);
    expect(output).not.toMatch(/(?<!\\)\]\(https:\/\/evil/);
    expect(output).toContain(String.raw`\<img src=x onerror=alert\(1\)\>`);
  });

  it("escapes fix titles and page URLs", () => {
    const report = makeReport([
      { ...makePage([okCategory()]), url: "https://example.com/<b>x</b>" },
      makePage([okCategory()]),
    ]);
    report.prioritized_fixes = [
      {
        rank: 1,
        finding_ids: ["abc123"],
        rule_id: "a11y/test",
        title: payload,
        description: "1 minor accessibility finding that should be addressed.",
        recommendation: "Fix it.",
        effort: "low",
        severity: "minor",
        category: "a11y",
        pages_affected: ["https://example.com"],
      },
    ];

    const output = renderMarkdownReport(report);

    expect(output).not.toMatch(/(?<!\\)<img/);
    expect(output).not.toMatch(/(?<!\\)<b>/);
  });
});
