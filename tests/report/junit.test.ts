import { describe, it, expect } from "vitest";

import { renderJunitReport } from "../../src/report/junit.js";
import {
  erroredCategory,
  makeFinding,
  makePage,
  makeReport,
  okCategory,
  skippedCategory,
} from "../helpers/reports.js";

// U+0001, which XML 1.0 cannot carry in any form.
const START_OF_HEADING = "\u{1}";

describe("renderJunitReport", () => {
  it("opens with an XML declaration and one testsuite per page", () => {
    const report = makeReport([
      { ...makePage([okCategory()]), url: "https://example.com/a" },
      { ...makePage([okCategory()]), url: "https://example.com/b" },
    ]);

    const output = renderJunitReport(report);

    expect(output.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
    expect(output.match(/<testsuite /g)).toHaveLength(2);
    expect(output).toContain('<testsuite name="https://example.com/a"');
    expect(output).toContain('<testsuite name="https://example.com/b"');
  });

  it("counts tests, failures and errors on the root and on each suite, leaving out skipped checks", () => {
    const findings = [makeFinding({ severity: "major" })];
    const page = makePage(
      [
        okCategory(),
        erroredCategory("Lighthouse timed out"),
        skippedCategory({ category: "bundle" }),
      ],
      findings,
    );
    const report = makeReport([page]);

    const output = renderJunitReport(report);

    expect(output).toContain(
      '<testsuites name="foxhole" tests="2" failures="1" errors="1" skipped="0" time="0">',
    );
    expect(output).toContain('tests="2" failures="1" errors="1" skipped="0" timestamp=');
    expect(output).not.toContain('name="Bundle"');
  });

  it("fails a category that has findings and lists each finding in the failure body", () => {
    const finding = makeFinding({
      severity: "critical",
      rule_id: "a11y/image-alt",
      title: "Images must have alternative text",
      selector: "img.hero",
    });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const output = renderJunitReport(report);

    expect(output).toContain(
      '<testcase classname="https://example.com" name="Accessibility" time="0">',
    );
    expect(output).toContain(
      '<failure message="1 finding: 1 critical, 0 major, 0 minor" type="findings">',
    );
    expect(output).toContain(
      "[critical] a11y/image-alt: Images must have alternative text (img.hero)",
    );
  });

  it("says which resource a bundle finding means", () => {
    const finding = makeFinding({
      category: "bundle",
      rule_id: "bundle/large-javascript-chunk",
      title: "Single JavaScript resource exceeds 200 KB",
      description: "/assets/app.js is 348.5 KB.",
    });
    const report = makeReport([makePage([okCategory({ category: "bundle" })], [finding])]);

    expect(renderJunitReport(report)).toContain(
      "Single JavaScript resource exceeds 200 KB: /assets/app.js is 348.5 KB.",
    );
  });

  it("passes a category with no findings", () => {
    const report = makeReport([makePage([okCategory({ findings_count: 0, major_count: 0 })])]);

    const output = renderJunitReport(report);

    expect(output).toContain(
      '<testcase classname="https://example.com" name="Accessibility" time="0"/>',
    );
  });

  it("reports an errored category as an error", () => {
    const report = makeReport([makePage([erroredCategory("Lighthouse timed out")])]);

    const output = renderJunitReport(report);

    expect(output).toMatch(
      /name="Performance" time="0">\s*<error message="Lighthouse timed out" type="errored"\/>/,
    );
  });

  it("reports a check skipped on the page, with its reason, as skipped", () => {
    const skipped = skippedCategory({ error: { message: "Lighthouse cannot measure it" } });
    const report = makeReport([makePage([okCategory(), skipped])]);

    const output = renderJunitReport(report);

    expect(output).toMatch(
      /name="Performance" time="0">\s*<skipped message="Lighthouse cannot measure it"\/>/,
    );
    expect(output).toContain('tests="2" failures="0" errors="0" skipped="1"');
  });

  it("escapes markup and drops characters XML 1.0 cannot carry", () => {
    const finding = makeFinding({ title: `Bad <b>"title"</b> & 'more'${START_OF_HEADING}` });
    const report = makeReport([
      { ...makePage([okCategory()], [finding]), url: "https://example.com/?a=1&b=<2>" },
    ]);

    const output = renderJunitReport(report);

    expect(output).toContain("Bad &lt;b&gt;&quot;title&quot;&lt;/b&gt; &amp; &apos;more&apos;");
    expect(output).toContain('name="https://example.com/?a=1&amp;b=&lt;2&gt;"');
    expect(output).not.toContain(START_OF_HEADING);
    expect(output).not.toContain("<b>");
  });
});
