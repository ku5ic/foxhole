import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, it, expect } from "vitest";
import { z } from "zod";

import {
  mapAxeViolationToFindings,
  parseAxeViolations,
  type AxeViolation,
} from "../../src/runner/axe.js";
import { RunnerError } from "../../src/errors.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

function loadFixture(): AxeViolation[] {
  const raw = readFileSync(path.resolve(__dirname, "../fixtures/axe-raw.json"), "utf8");
  return parseAxeViolations(JSON.parse(raw));
}

const PAGE_URL = "https://example.com";

function makeViolation(overrides: Partial<AxeViolation> = {}): AxeViolation {
  return {
    id: "image-alt",
    impact: "critical",
    help: "Images must have alternate text",
    description: "Ensures img elements have alternate text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt",
    tags: ["wcag2a", "wcag111"],
    nodes: [{ target: ["img.hero"], html: '<img src="x.png" class="hero">' }],
    ...overrides,
  };
}

describe("mapAxeViolationToFindings - docs link", () => {
  const axeVersion = z
    .object({ version: z.string() })
    .parse(createRequire(import.meta.url)("axe-core/package.json")).version;
  const majorMinor = axeVersion.split(".").slice(0, 2).join(".");

  it("links the rule to Deque's page for the installed axe-core version", () => {
    const [finding] = mapAxeViolationToFindings(makeViolation({ id: "image-alt" }), PAGE_URL);
    expect(finding?.docs_url).toBe(`https://dequeuniversity.com/rules/axe/${majorMinor}/image-alt`);
  });

  it("gives a rule with an unreadable id no link", () => {
    const [finding] = mapAxeViolationToFindings(makeViolation({ id: "Image Alt!" }), PAGE_URL);
    expect(finding?.docs_url).toBeNull();
  });
});

describe("mapAxeViolationToFindings - catalog hit", () => {
  it("uses catalog severity for a catalogued rule", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({ id: "image-alt", impact: "serious" }),
      PAGE_URL,
    );
    expect(finding?.severity).toBe("critical");
    expect(finding?.title).toBe("Images must have alternative text");
  });

  it("uses catalog recommendation for a catalogued rule", () => {
    const [finding] = mapAxeViolationToFindings(makeViolation({ id: "image-alt" }), PAGE_URL);
    expect(finding?.recommendation).toContain("alt");
    expect(finding?.recommendation).not.toContain("axe-core documentation");
  });

  it("uses catalog wcag for a catalogued rule", () => {
    const [finding] = mapAxeViolationToFindings(makeViolation({ id: "image-alt" }), PAGE_URL);
    expect(finding?.wcag).toBe("1.1.1");
  });

  it("uses catalog effort for a catalogued rule", () => {
    const [finding] = mapAxeViolationToFindings(makeViolation({ id: "image-alt" }), PAGE_URL);
    expect(finding?.effort).toBe("low");
  });
});

describe("mapAxeViolationToFindings - catalog miss fallback", () => {
  it.each(["constructor", "toString", "__proto__"])(
    "falls back to major for a page-supplied impact named like an object member (%s)",
    (impact) => {
      const [finding] = mapAxeViolationToFindings(
        makeViolation({ id: "custom-unknown-rule", impact }),
        PAGE_URL,
      );
      expect(finding?.severity).toBe("major");
    },
  );

  it("maps axe impact to severity when rule is not in catalog", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({ id: "custom-unknown-rule", impact: "serious" }),
      PAGE_URL,
    );
    expect(finding?.severity).toBe("critical");
  });

  it("ignores page-supplied text and builds its own when the rule is not in catalog", () => {
    const payload = "<img src=x onerror=alert(1)> [click](https://evil.example)";
    const [finding] = mapAxeViolationToFindings(
      makeViolation({
        id: "custom-unknown-rule",
        help: payload,
        description: payload,
        helpUrl: "https://evil.example/phish",
      }),
      PAGE_URL,
    );
    const text = `${finding?.title ?? ""} ${finding?.description ?? ""} ${finding?.recommendation ?? ""}`;
    expect(text).not.toContain("<img");
    expect(text).not.toContain("evil.example");
    expect(finding?.title).toContain("custom-unknown-rule");
    expect(finding?.recommendation).toContain(
      "https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md",
    );
  });

  it("replaces a rule id that is not a plain axe id", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({ id: "x<script>alert(1)</script>" }),
      PAGE_URL,
    );
    expect(finding?.rule_id).toBe("a11y/unknown-rule");
    expect(finding?.title).not.toContain("<script>");
  });

  it("replaces a plain rule id longer than any axe id", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({ id: "r".repeat(100_000) }),
      PAGE_URL,
    );
    expect(finding?.rule_id).toBe("a11y/unknown-rule");
    expect(finding?.title).toBe("Accessibility rule with an unreadable id failed");
  });

  it("falls back to extractWcag from tags when rule is not in catalog", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({ id: "custom-unknown-rule", tags: ["wcag2a", "wcag143"] }),
      PAGE_URL,
    );
    expect(finding?.wcag).toBe("1.4.3");
  });

  it("sets wcag null when tags have no numeric clause tag", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({ id: "custom-unknown-rule", tags: ["wcag2aa", "best-practice"] }),
      PAGE_URL,
    );
    expect(finding?.wcag).toBeNull();
  });
});

describe("mapAxeViolationToFindings - multi-node", () => {
  it("produces one Finding per node", () => {
    const violation = makeViolation({
      id: "image-alt",
      nodes: [
        { target: ["img.hero"], html: '<img class="hero">' },
        { target: ["img.logo"], html: '<img class="logo">' },
      ],
    });
    const findings = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(findings).toHaveLength(2);
  });

  it("produces distinct IDs for distinct nodes", () => {
    const violation = makeViolation({
      id: "image-alt",
      nodes: [
        { target: ["img.hero"], html: '<img class="hero">' },
        { target: ["img.logo"], html: '<img class="logo">' },
      ],
    });
    const findings = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(findings[0]?.id).not.toBe(findings[1]?.id);
  });

  it("sets selector to null for missing node target", () => {
    const violation = makeViolation({
      nodes: [{ target: [], html: "<img>" }],
    });
    const [finding] = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(finding?.selector).toBeNull();
  });
});

describe("mapAxeViolationToFindings - no-nodes case", () => {
  it("produces one Finding with null selector when nodes is empty", () => {
    const violation = makeViolation({ id: "document-title", nodes: [] });
    const findings = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.selector).toBeNull();
  });
});

describe("mapAxeViolationToFindings - ID stability", () => {
  it("produces the same ID across two calls for the same violation on the same page", () => {
    const violation = makeViolation({ id: "image-alt" });
    const [a] = mapAxeViolationToFindings(violation, PAGE_URL);
    const [b] = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(a?.id).toBe(b?.id);
  });

  it("produces different IDs for the same violation on different pages", () => {
    const violation = makeViolation({ id: "image-alt" });
    const [a] = mapAxeViolationToFindings(violation, "https://example.com/page-a");
    const [b] = mapAxeViolationToFindings(violation, "https://example.com/page-b");
    expect(a?.id).not.toBe(b?.id);
  });

  it("produces 16-character hex IDs", () => {
    const [finding] = mapAxeViolationToFindings(makeViolation(), PAGE_URL);
    expect(finding?.id).toHaveLength(16);
    expect(finding?.id).toMatch(/^[0-9a-f]{16}$/);
  });
});

function summaryNode(failureSummary: string): AxeViolation["nodes"][number] {
  return { target: ["p"], html: "<p>", failureSummary };
}

describe("mapAxeViolationToFindings - per-element detail", () => {
  const summary =
    "Fix any of the following:\n  Element has insufficient color contrast of 2.5 (foreground color: #777777, background color: #ffffff)";

  it("keeps axe's failure summary for the element", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({ nodes: [{ target: ["p"], html: "<p>", failureSummary: summary }] }),
      PAGE_URL,
    );
    expect(finding?.detail).toBe(summary);
  });

  it("caps a long failure summary", () => {
    const [finding] = mapAxeViolationToFindings(
      makeViolation({
        nodes: [{ target: ["p"], html: "<p>", failureSummary: "x".repeat(10_000) }],
      }),
      PAGE_URL,
    );
    expect(finding?.detail?.length).toBeLessThanOrEqual(1000);
  });

  it("gives a node with no failure summary no detail", () => {
    const [finding] = mapAxeViolationToFindings(makeViolation(), PAGE_URL);
    expect(finding?.detail).toBeNull();
  });

  it("keeps the ID when only the measured values in the summary change", () => {
    const [a] = mapAxeViolationToFindings(
      makeViolation({ nodes: [summaryNode("contrast of 2.5")] }),
      PAGE_URL,
    );
    const [b] = mapAxeViolationToFindings(
      makeViolation({ nodes: [summaryNode("contrast of 2.6")] }),
      PAGE_URL,
    );
    expect(a?.id).toBe(b?.id);
  });
});

describe("mapAxeViolationToFindings - selector handling", () => {
  it("truncates selectors over 200 characters", () => {
    const longSelector = "a".repeat(250);
    const violation = makeViolation({
      nodes: [{ target: [longSelector], html: "<a>" }],
    });
    const [finding] = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(finding?.selector?.length).toBeLessThanOrEqual(200);
  });

  it("strips angle brackets from selectors", () => {
    const violation = makeViolation({
      nodes: [{ target: ["div > <span>"], html: "<span>" }],
    });
    const [finding] = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(finding?.selector).not.toContain("<");
    expect(finding?.selector).not.toContain(">");
  });

  it("strips backticks from selectors", () => {
    const violation = makeViolation({
      nodes: [{ target: ["div[data-x=`foo`]"], html: "<div>" }],
    });
    const [finding] = mapAxeViolationToFindings(violation, PAGE_URL);
    expect(finding?.selector).not.toContain("`");
  });
});

describe("mapAxeViolationToFindings - fixture round-trip", () => {
  it("maps all violations in axe-raw.json without throwing", () => {
    const violations = loadFixture();
    expect(() => violations.flatMap((v) => mapAxeViolationToFindings(v, PAGE_URL))).not.toThrow();
  });

  it("produces well-formed findings from the fixture", () => {
    const violations = loadFixture();
    const findings = violations.flatMap((v) => mapAxeViolationToFindings(v, PAGE_URL));
    for (const finding of findings) {
      expect(finding.id).toHaveLength(16);
      expect(finding.category).toBe("a11y");
      expect(finding.rule_id).toMatch(/^a11y\//);
      expect(finding.source).toBeNull();
      expect(finding.url).toBe(PAGE_URL);
    }
  });
});

describe("parseAxeViolations", () => {
  const validViolation = {
    id: "image-alt",
    impact: "critical",
    description: "Ensures img elements have alternate text",
    help: "Images must have alternate text",
    helpUrl: "https://dequeuniversity.com/rules/axe/4.10/image-alt",
    tags: ["wcag2a"],
    nodes: [{ target: ["img"], html: "<img>" }],
  };

  it("accepts a valid violations array", () => {
    const result = parseAxeViolations([validViolation]);
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe("image-alt");
  });

  it("accepts an empty array", () => {
    expect(parseAxeViolations([])).toEqual([]);
  });

  it("joins a shadow DOM target, one selector per root, into a single path", () => {
    const node = { target: [["#host", "my-card", "img"]], html: "<img>" };

    const [violation] = parseAxeViolations([{ ...makeViolation(), nodes: [node] }]);

    expect(violation?.nodes[0]?.target).toEqual(["#host my-card img"]);
  });

  it("throws RunnerError when input is not an array", () => {
    expect(() => parseAxeViolations({ violations: [] })).toThrow(RunnerError);
  });

  it("throws RunnerError when a violation is missing required fields", () => {
    expect(() => parseAxeViolations([{ id: "foo" }])).toThrow(RunnerError);
  });

  it("throws RunnerError when nodes entries are missing required fields", () => {
    const bad = { ...validViolation, nodes: [{ html: "<img>" }] };
    expect(() => parseAxeViolations([bad])).toThrow(RunnerError);
  });
});

function withSource(source: unknown): AxeViolation {
  return makeViolation({ nodes: [{ target: ["img.hero"], html: "<img>", source }] });
}

describe("mapAxeViolationToFindings - source candidate", () => {
  const candidate = { file: "src/App.svelte", line: 3, column: 5, element_id: null };

  it("keeps the candidate the page read from the node's element", () => {
    const [finding] = mapAxeViolationToFindings(withSource(candidate), PAGE_URL);

    expect(finding?.source_candidate).toEqual(candidate);
  });

  it("keeps none for a malformed candidate", () => {
    const [finding] = mapAxeViolationToFindings(withSource({ file: 7 }), PAGE_URL);

    expect(finding?.source_candidate).toBeUndefined();
  });

  it("gives a finding the same ID with or without a candidate", () => {
    const [located] = mapAxeViolationToFindings(withSource(candidate), PAGE_URL);
    const [bare] = mapAxeViolationToFindings(withSource(undefined), PAGE_URL);

    expect(located?.id).toBe(bare?.id);
  });
});
