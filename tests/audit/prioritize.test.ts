import { describe, it, expect } from "vitest";

import { filterFixes, prioritizeFindings } from "../../src/audit/prioritize.js";
import { catalog } from "../../src/catalog/index.js";
import { makeFinding } from "../helpers/reports.js";

describe("prioritizeFindings", () => {
  it("returns an empty array for no findings", () => {
    expect(prioritizeFindings([])).toHaveLength(0);
  });

  it("links a fix to its first finding's docs", () => {
    const docsUrl = "https://dequeuniversity.com/rules/axe/4.14/image-alt";
    const findings = [
      makeFinding({ id: "a", rule_id: "a11y/image-alt", docs_url: docsUrl }),
      makeFinding({ id: "b", rule_id: "a11y/image-alt", docs_url: docsUrl }),
    ];
    const [fix] = prioritizeFindings(findings);
    expect(fix?.docs_url).toBe(docsUrl);
  });

  it.each([
    [[true, true], "2 minor accessibility findings, all accepted by the baseline."],
    [
      [true, false],
      "2 minor accessibility findings that should be addressed, 1 accepted by the baseline.",
    ],
    [[false, false], "2 minor accessibility findings that should be addressed."],
  ])("says how many of a fix's findings the baseline accepted (%j)", (accepted, description) => {
    const findings = accepted.map((flag, index) =>
      makeFinding({ id: String(index), accepted: flag }),
    );
    expect(prioritizeFindings(findings)[0]?.description).toBe(description);
  });

  it("groups findings by rule_id", () => {
    const findings = [
      makeFinding({ id: "a", rule_id: "a11y/image-alt" }),
      makeFinding({ id: "b", rule_id: "a11y/image-alt" }),
      makeFinding({ id: "c", rule_id: "semantic/missing-h1" }),
    ];
    const fixes = prioritizeFindings(findings);
    expect(fixes).toHaveLength(2);
    const altFix = fixes.find((f) => f.rule_id === "a11y/image-alt");
    expect(altFix?.finding_ids).toHaveLength(2);
  });

  it("uses max severity across the group, not first (PRIO-1)", () => {
    const findings = [
      makeFinding({ id: "a", rule_id: "a11y/image-alt", severity: "minor" }),
      makeFinding({ id: "b", rule_id: "a11y/image-alt", severity: "critical" }),
      makeFinding({ id: "c", rule_id: "a11y/image-alt", severity: "major" }),
    ];
    const [fix] = prioritizeFindings(findings);
    expect(fix?.severity).toBe("critical");
  });

  it("uses max effort across the group, not first (PRIO-1)", () => {
    const findings = [
      makeFinding({ id: "a", rule_id: "a11y/image-alt", effort: "low" }),
      makeFinding({ id: "b", rule_id: "a11y/image-alt", effort: "high" }),
    ];
    const [fix] = prioritizeFindings(findings);
    expect(fix?.effort).toBe("high");
  });

  it("produces sequential ranks starting at 1", () => {
    const findings = [
      makeFinding({ id: "a", rule_id: "a11y/image-alt", severity: "critical" }),
      makeFinding({ id: "b", rule_id: "semantic/missing-h1", severity: "minor" }),
    ];
    const fixes = prioritizeFindings(findings);
    const ranks = fixes.map((f) => f.rank).sort((a, b) => a - b);
    expect(ranks).toEqual([1, 2]);
  });

  it("sorts critical fixes before minor fixes", () => {
    const findings = [
      makeFinding({ id: "a", rule_id: "semantic/missing-h1", severity: "minor" }),
      makeFinding({ id: "b", rule_id: "a11y/image-alt", severity: "critical" }),
    ];
    const fixes = prioritizeFindings(findings);
    expect(fixes[0]?.severity).toBe("critical");
    expect(fixes[1]?.severity).toBe("minor");
  });

  it("ranks a cheaper fix first within a severity, before the finding count", () => {
    const fixes = prioritizeFindings([
      makeFinding({ id: "h1", rule_id: "a11y/region", effort: "high" }),
      makeFinding({ id: "h2", rule_id: "a11y/region", effort: "high" }),
      makeFinding({ id: "l1", rule_id: "a11y/image-alt", effort: "low" }),
    ]);
    expect(fixes.map((fix) => fix.rule_id)).toEqual(["a11y/image-alt", "a11y/region"]);
  });

  it("says what to do, from the catalog", () => {
    const [fix] = prioritizeFindings([makeFinding({ rule_id: "a11y/image-alt" })]);
    expect(fix?.recommendation).toBe(catalog["a11y/image-alt"]?.recommendation);
  });

  it("collects pages_affected across all findings in the group", () => {
    const findings = [
      makeFinding({ id: "a", rule_id: "a11y/image-alt", url: "https://example.com/a" }),
      makeFinding({ id: "b", rule_id: "a11y/image-alt", url: "https://example.com/b" }),
      makeFinding({ id: "c", rule_id: "a11y/image-alt", url: "https://example.com/a" }),
    ];
    const [fix] = prioritizeFindings(findings);
    expect(fix?.pages_affected).toHaveLength(2);
    expect(fix?.pages_affected).toContain("https://example.com/a");
    expect(fix?.pages_affected).toContain("https://example.com/b");
  });
});

describe("filterFixes", () => {
  const fixes = prioritizeFindings([
    makeFinding({
      id: "a",
      rule_id: "a11y/label",
      severity: "critical",
      url: "http://127.0.0.1:5000/a",
    }),
    makeFinding({
      id: "b",
      rule_id: "perf/x",
      category: "perf",
      severity: "major",
      url: "http://127.0.0.1:5000/b",
    }),
    makeFinding({
      id: "c",
      rule_id: "a11y/image-alt",
      severity: "minor",
      url: "http://127.0.0.1:5000/b",
    }),
  ]);

  it("keeps the fixes matching every filter given", () => {
    const result = filterFixes(fixes, { severity: ["critical", "minor"], category: ["a11y"] });
    expect(result.map((fix) => fix.rule_id)).toEqual(["a11y/label", "a11y/image-alt"]);
  });

  it("matches a page by path and query, whatever port served it", () => {
    const result = filterFixes(fixes, { page: "http://127.0.0.1:6000/b" });
    expect(result.map((fix) => fix.rule_id)).toEqual(["perf/x", "a11y/image-alt"]);
  });
});
