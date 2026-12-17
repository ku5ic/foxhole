import { describe, it, expect } from "vitest";

import { renderGithubAnnotations } from "../../src/report/github.js";
import { erroredCategory, makeFix, makePage, makeReport, okCategory } from "../helpers/reports.js";

describe("renderGithubAnnotations", () => {
  it("writes one annotation per fix, its level taken from the fix severity", () => {
    const report = {
      ...makeReport([makePage([okCategory()])]),
      prioritized_fixes: [
        makeFix(),
        makeFix({ severity: "major", rule_id: "perf/bootup-time", title: "Reduce JS time" }),
        makeFix({ severity: "minor", rule_id: "semantic/multiple-h1", title: "One h1" }),
      ],
    };

    const lines = renderGithubAnnotations(report).trimEnd().split("\n");

    expect(lines).toEqual([
      "::error title=Images must have alternative text::a11y/image-alt on 1 page (https://example.com/). Add an alt attribute.",
      "::warning title=Reduce JS time::perf/bootup-time on 1 page (https://example.com/). Add an alt attribute.",
      "::notice title=One h1::semantic/multiple-h1 on 1 page (https://example.com/). Add an alt attribute.",
    ]);
  });

  it("names the first three affected pages and counts the rest", () => {
    const pages = ["a", "b", "c", "d", "e"].map((name) => `https://example.com/${name}`);
    const report = {
      ...makeReport([makePage([okCategory()])]),
      prioritized_fixes: [makeFix({ pages_affected: pages })],
    };

    expect(renderGithubAnnotations(report)).toContain(
      "a11y/image-alt on 5 pages (https://example.com/a, https://example.com/b, https://example.com/c and 2 more).",
    );
  });

  it("writes an error annotation for each errored check", () => {
    const report = makeReport([makePage([erroredCategory("Lighthouse timed out")])]);

    expect(renderGithubAnnotations(report)).toBe(
      "::error title=Performance check errored::https://example.com: Lighthouse timed out\n",
    );
  });

  it("escapes page text so it cannot end the command or start a new one", () => {
    const report = {
      ...makeReport([makePage([okCategory()])]),
      prioritized_fixes: [
        makeFix({
          title: "Bad: title, 100%",
          recommendation: "Line one\r\n::error::forged",
        }),
      ],
    };

    const output = renderGithubAnnotations(report);

    expect(output).toBe(
      "::error title=Bad%3A title%2C 100%25::a11y/image-alt on 1 page (https://example.com/). Line one%0D%0A::error::forged\n",
    );
    expect(output.trimEnd().split("\n")).toHaveLength(1);
  });

  it("writes nothing for a clean report", () => {
    const report = makeReport([makePage([okCategory()])]);

    expect(renderGithubAnnotations(report)).toBe("");
  });
});
