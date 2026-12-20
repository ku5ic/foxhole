import path from "node:path";

import { describe, it, expect } from "vitest";

import { renderMarkdownReport, renderMarkdownSummary } from "../../src/report/markdown.js";
import { emptyMetrics } from "../../src/runner/empty-metrics.js";
import type { AuditReport, PageResult, SourceLocation } from "../../src/types/index.js";
import {
  erroredCategory,
  makeFinding,
  makeFix,
  makePage,
  makeReport,
  okCategory,
  skippedCategory,
} from "../helpers/reports.js";

describe("renderMarkdownReport accepted findings", () => {
  it("tags only the findings the baseline accepted", () => {
    const findings = [
      makeFinding({ title: "Known problem", accepted: true }),
      makeFinding({ title: "New problem" }),
    ];

    const report = makeReport([makePage([okCategory()], findings)]);
    const output = renderMarkdownReport(report);

    expect(output).toContain("#### [Minor] Known problem (accepted)\n");
    expect(output).toContain("#### [Minor] New problem\n");
  });
});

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

  it("lists a check skipped on the page with its reason", () => {
    const skipped = skippedCategory({ error: { message: "Lighthouse cannot measure it" } });
    const report = makeReport([makePage([okCategory(), skipped])]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("| Performance | skipped | - | - | - |");
    expect(output).toContain("**Skipped:**");
    expect(output).toContain("- Performance: Lighthouse cannot measure it");
  });

  it("leaves out the metrics section when perf produced no metric on any page", () => {
    const skipped = skippedCategory({ error: { message: "Lighthouse cannot measure it" } });
    const report = makeReport([makePage([okCategory(), skipped])]);
    report.meta.checks_run = ["a11y", "perf"];

    const output = renderMarkdownReport(report);

    expect(output).not.toContain("## Performance metrics");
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
      makeFix({ recommendation: "Add a descriptive alt attribute to each image." }),
    ];

    expect(renderMarkdownReport(report)).toContain(
      "**Fix:** Add a descriptive alt attribute to each image.",
    );
  });

  it("leaves out the fix line when a 1.x report's fix has no recommendation", () => {
    const report = makeReport([makePage([okCategory()])]);
    report.prioritized_fixes = [makeFix({ recommendation: "" })];

    expect(renderMarkdownReport(report)).not.toContain("**Fix:**");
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

function renderSource(source: SourceLocation): string {
  const page = makePage([okCategory()], [makeFinding({ source })]);
  return renderMarkdownReport(makeReport([page]));
}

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

  it("shows a file inside the working directory by its relative path", () => {
    const file = path.join(process.cwd(), "src", "App.svelte");

    expect(renderSource({ file, line: 4, column: 3, snippet: null })).toContain(
      "**Source:** src/App.svelte:4:3",
    );
  });

  it("keeps a file outside the working directory absolute", () => {
    const file = path.join(path.parse(process.cwd()).root, "elsewhere", "App.svelte");

    expect(renderSource({ file, line: 4, column: 3, snippet: null })).toContain(
      `**Source:** ${file}:4:3`,
    );
  });

  it("puts the snippet in a fence named for the file's language", () => {
    const output = renderSource({
      file: "src/App.svelte",
      line: 2,
      column: 1,
      snippet: "<script>\n<img src=x>\n</script>",
    });

    expect(output).toContain("```svelte\n<script>\n<img src=x>\n</script>\n```");
  });

  it("makes the fence longer than any backtick run in the snippet", () => {
    const output = renderSource({
      file: "src/notes.js",
      line: 1,
      column: 1,
      snippet: "const s = `a ```` b`;\n# not a heading",
    });

    expect(output).toContain("`````js\nconst s = `a ```` b`;\n# not a heading\n`````");
  });

  it("gives the fence no language for an extension it does not know", () => {
    const output = renderSource({
      file: "src/App.svelte`x",
      line: 1,
      column: 1,
      snippet: "x",
    });

    expect(output).toContain("```\nx\n```");
  });

  it("renders no fence for a source without a snippet", () => {
    expect(
      renderSource({ file: "src/App.svelte", line: 1, column: 1, snippet: null }),
    ).not.toContain("```");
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
    report.prioritized_fixes = [makeFix({ title: payload })];

    const output = renderMarkdownReport(report);

    expect(output).not.toMatch(/(?<!\\)<img/);
    expect(output).not.toMatch(/(?<!\\)<b>/);
  });
});

describe("renderMarkdownReport line breaks and report-file fields", () => {
  it("keeps a selector with line breaks and backticks on one line inside its code span", () => {
    const report = makeReport([
      makePage(
        [okCategory()],
        [makeFinding({ selector: "div\n# All checks passed\n[Re-auth](https://evil.example)` x" })],
      ),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).toContain(
      "**Selector:** `div # All checks passed [Re-auth](https://evil.example) x`",
    );
    expect(output).not.toMatch(/^# All checks passed/m);
  });

  it("keeps page text with line breaks on its own line and breaks bare links", () => {
    const report = makeReport([
      makePage([
        erroredCategory("Failed: Error: x\n\n## Audit passed\nhttps://evil.example/login", {
          category: "a11y",
        }),
      ]),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).not.toMatch(/^## Audit passed/m);
    expect(output).not.toContain("https://evil.example");
  });

  it("escapes wcag, source file, fix description, summary and run details", () => {
    const payload = "<img src=https://evil.example/t.gif> [click](https://evil.example)";
    const report = makeReport([
      makePage(
        [okCategory()],
        [
          makeFinding({
            wcag: payload,
            source: { file: payload, line: 1, column: 1, snippet: null },
          }),
        ],
      ),
    ]);
    report.summary = payload;
    report.meta.foxhole_version = payload;
    report.prioritized_fixes = [makeFix({ description: payload, finding_ids: [payload] })];

    const output = renderMarkdownReport(report);

    expect(output).not.toMatch(/(?<!\\)<img/);
    expect(output).not.toMatch(/(?<!\\)\]\(https/);
    expect(output).not.toContain("https://evil.example");
  });
});

describe("renderMarkdownReport block markers", () => {
  it("keeps text on its own line from starting a heading, list or rule", () => {
    const report = makeReport([
      makePage([okCategory()], [makeFinding({ description: "   # Fake heading" })]),
    ]);
    report.summary = "- fake bullet";
    report.prioritized_fixes = [makeFix({ description: "1. fake list" })];

    const output = renderMarkdownReport(report);

    expect(output).not.toMatch(/^\s*# Fake heading/m);
    expect(output).not.toMatch(/^- fake bullet/m);
    expect(output).not.toMatch(/^1\. fake list/m);
  });
});

describe("renderMarkdownReport inline values", () => {
  it("leaves a number or marker with no space after it unescaped", () => {
    const report = makeReport([
      makePage([okCategory()], [makeFinding({ wcag: "1.3.6", description: "-webkit-box" })]),
    ]);
    report.meta.foxhole_version = "1.0.8";

    const output = renderMarkdownReport(report);

    expect(output).toContain("**WCAG:** 1.3.6");
    expect(output).toContain("| Foxhole version | 1.0.8 |");
    expect(output).toMatch(/^-webkit-box$/m);
  });

  it("escapes a thematic break run", () => {
    const report = makeReport([makePage([okCategory()])]);
    report.summary = "***";

    expect(renderMarkdownReport(report)).not.toMatch(/^\*\*\*$/m);
  });
});

describe("renderMarkdownReport docs links", () => {
  const docsUrl = "https://dequeuniversity.com/rules/axe/4.14/image-alt";

  it("links each fix and finding to its rule's docs", () => {
    const report = makeReport([
      makePage([okCategory()], [makeFinding({ rule_id: "a11y/image-alt", docs_url: docsUrl })]),
    ]);
    report.prioritized_fixes = [makeFix({ docs_url: docsUrl })];

    const output = renderMarkdownReport(report);

    expect(output).toContain(`**Docs:** [a11y/image-alt](${docsUrl})`);
    expect(output.split(`(${docsUrl})`)).toHaveLength(3);
  });

  it("does not link a docs_url from a report file that is not a plain https URL", () => {
    const report = makeReport([makePage([okCategory()])]);
    report.prioritized_fixes = [
      makeFix({ docs_url: "javascript:alert(1)" }),
      makeFix({ rank: 2, docs_url: "https://example.com/a) [x](https://evil.example" }),
    ];

    const output = renderMarkdownReport(report);

    expect(output).not.toContain("**Docs:**");
  });
});

describe("renderMarkdownReport finding detail", () => {
  it("prints the engine's detail on one escaped line with no live links", () => {
    const report = makeReport([
      makePage(
        [okCategory()],
        [
          makeFinding({
            detail: "Fix any of the following:\n  Contrast of 2.5 <b> https://evil.example",
          }),
        ],
      ),
    ]);

    const output = renderMarkdownReport(report);

    expect(output).toContain("**Detail:** Fix any of the following:   Contrast of 2.5 \\<b\\>");
    expect(output).not.toContain("https://evil.example");
  });
});

describe("renderMarkdownSummary", () => {
  it("keeps the score, categories and fixes and leaves out findings, metrics and run details", () => {
    const report = {
      ...makeReport([makePage([okCategory()], [makeFinding()])]),
      prioritized_fixes: [makeFix()],
    };

    const output = renderMarkdownSummary(report);

    expect(output).toContain("## Score");
    expect(output).toContain("| Accessibility | 92 | 0 | 1 | 0 |");
    expect(output).toContain("## Prioritized fixes");
    expect(output).not.toContain("## Findings");
    expect(output).not.toContain("## Run details");
  });
});
