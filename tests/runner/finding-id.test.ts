import { describe, it, expect } from "vitest";

import {
  computeFindingId,
  buildSemanticPath,
  buildTextFingerprint,
  disambiguateFindingIds,
} from "../../src/runner/finding-id.js";
import { makeFinding } from "../../src/runner/make-finding.js";
import type { Finding, PageResult } from "../../src/types/index.js";
import { emptyMetrics } from "../../src/runner/empty-metrics.js";

const BASE_INPUT = {
  pageUrl: "https://example.com/page",
  ruleId: "a11y/image-alt",
  semanticPath: "img",
  textFingerprint: "image-alt: img.hero-banner",
};

describe("computeFindingId", () => {
  it("produces exactly 16 hex characters", () => {
    const id = computeFindingId(BASE_INPUT);
    expect(id).toHaveLength(16);
  });

  it("output is lowercase hex", () => {
    const id = computeFindingId(BASE_INPUT);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("same inputs produce the same output across multiple calls (stability)", () => {
    const first = computeFindingId(BASE_INPUT);
    const second = computeFindingId(BASE_INPUT);
    const third = computeFindingId({ ...BASE_INPUT });
    expect(first).toBe(second);
    expect(first).toBe(third);
  });

  it("different rule IDs produce different IDs", () => {
    const a = computeFindingId({ ...BASE_INPUT, ruleId: "a11y/image-alt" });
    const b = computeFindingId({ ...BASE_INPUT, ruleId: "a11y/label" });
    expect(a).not.toBe(b);
  });

  it("different page URLs produce different IDs", () => {
    const a = computeFindingId({ ...BASE_INPUT, pageUrl: "https://example.com/page" });
    const b = computeFindingId({ ...BASE_INPUT, pageUrl: "https://example.com/other" });
    expect(a).not.toBe(b);
  });

  it.each([
    ["port", "http://127.0.0.1:51234/page", "http://127.0.0.1:60123/page"],
    ["origin", "https://staging.example.com/page", "https://example.com/page"],
  ])("ignores the %s, so the same page keeps its IDs", (_case, first, second) => {
    const a = computeFindingId({ ...BASE_INPUT, pageUrl: first });
    const b = computeFindingId({ ...BASE_INPUT, pageUrl: second });
    expect(a).toBe(b);
  });

  it("different queries produce different IDs", () => {
    const a = computeFindingId({ ...BASE_INPUT, pageUrl: "https://example.com/page?tab=1" });
    const b = computeFindingId({ ...BASE_INPUT, pageUrl: "https://example.com/page?tab=2" });
    expect(a).not.toBe(b);
  });

  it("different semantic paths produce different IDs", () => {
    const a = computeFindingId({ ...BASE_INPUT, semanticPath: "img" });
    const b = computeFindingId({ ...BASE_INPUT, semanticPath: "img#hero" });
    expect(a).not.toBe(b);
  });

  it("different text fingerprints produce different IDs", () => {
    const a = computeFindingId({ ...BASE_INPUT, textFingerprint: "image-alt: img.hero-banner" });
    const b = computeFindingId({ ...BASE_INPUT, textFingerprint: "image-alt: img.logo" });
    expect(a).not.toBe(b);
  });

  it("whitespace differences in text fingerprint produce different IDs (no normalization)", () => {
    const a = computeFindingId({ ...BASE_INPUT, textFingerprint: "image-alt: img" });
    const b = computeFindingId({ ...BASE_INPUT, textFingerprint: "image-alt:  img" });
    expect(a).not.toBe(b);
  });

  it("empty semanticPath is handled without error", () => {
    const id = computeFindingId({ ...BASE_INPUT, semanticPath: "" });
    expect(id).toHaveLength(16);
    expect(id).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("buildSemanticPath", () => {
  it("extracts tag name from simple outerHTML", () => {
    expect(buildSemanticPath("<img src='hero.png'>")).toBe("img");
  });

  it("includes id when present", () => {
    expect(buildSemanticPath('<input id="email" type="email">')).toBe("input#email");
  });

  it("includes aria-label when id is absent", () => {
    expect(buildSemanticPath('<button aria-label="Close dialog">X</button>')).toBe(
      "button:Close dialog",
    );
  });

  it("includes role when id and aria-label are absent", () => {
    expect(buildSemanticPath('<div role="button" class="btn">Click</div>')).toBe(
      "div[role=button]",
    );
  });

  it.each([
    ['<div class="card"><button id="buy">Buy</button></div>'],
    ['<div class="card"><nav aria-label="Main"></nav></div>'],
    ['<div class="card"><span role="button">Go</span></div>'],
  ])("reads attributes from the opening tag only, not a descendant: %s", (html) => {
    expect(buildSemanticPath(html)).toBe("div");
  });

  it("keeps a quoted value whole when it contains a >", () => {
    expect(buildSemanticPath('<button aria-label="Next > step">Go</button>')).toBe(
      "button:Next > step",
    );
  });

  it("falls back to tag name when no identifying attributes", () => {
    expect(buildSemanticPath("<select><option>A</option></select>")).toBe("select");
  });

  it("is case-insensitive on tag name", () => {
    expect(buildSemanticPath("<IMG src='x.png'>")).toBe("img");
  });

  it("handles empty string without throwing", () => {
    const result = buildSemanticPath("");
    expect(typeof result).toBe("string");
  });
});

describe("buildTextFingerprint", () => {
  it("concatenates ruleId and detail with colon separator", () => {
    const result = buildTextFingerprint({ ruleId: "a11y/label", detail: "input has no label" });
    expect(result).toBe("a11y/label: input has no label");
  });

  it("keeps details that differ only past the 64th character apart", () => {
    const shared = "main > section.pricing > div.card-grid > div.card:nth-child";
    const a = buildTextFingerprint({ ruleId: "a11y/label", detail: `${shared}(1) > input` });
    const b = buildTextFingerprint({ ruleId: "a11y/label", detail: `${shared}(2) > input` });
    expect(a).not.toBe(b);
  });

  it("preserves internal whitespace without normalization", () => {
    const a = buildTextFingerprint({ ruleId: "a11y/label", detail: "two  spaces" });
    const b = buildTextFingerprint({ ruleId: "a11y/label", detail: "two spaces" });
    expect(a).not.toBe(b);
  });
});

function altlessImage(pageUrl: string): Finding {
  return makeFinding({
    category: "semantic",
    ruleId: "semantic/img-no-alt",
    pageUrl,
    title: "Image has no alt attribute",
    description: "Image has no alt attribute",
    recommendation: "Add an alt attribute.",
    severity: "major",
    effort: "low",
    semanticPath: "img",
    textFingerprint: buildTextFingerprint({ ruleId: "img-no-alt", detail: "Image has no alt" }),
  });
}

function page(url: string, findings: Finding[]): PageResult {
  return {
    url,
    status: "ok",
    error: null,
    score: 100,
    audited_at: "2026-12-16T00:00:00.000Z",
    duration_ms: 0,
    findings,
    metrics: emptyMetrics(),
    categories: [],
  };
}

function ids(pages: PageResult[]): string[] {
  return pages.flatMap((p) => p.findings.map((finding) => finding.id));
}

describe("disambiguateFindingIds", () => {
  it("gives two alt-less images on one page distinct IDs", () => {
    const url = "https://example.com/";
    const [result] = disambiguateFindingIds([page(url, [altlessImage(url), altlessImage(url)])]);

    expect(new Set(result?.findings.map((finding) => finding.id)).size).toBe(2);
  });

  it("gives the same path on two origins distinct IDs", () => {
    const pages = disambiguateFindingIds([
      page("https://a.example/", [altlessImage("https://a.example/")]),
      page("https://b.example/", [altlessImage("https://b.example/")]),
    ]);

    expect(new Set(ids(pages)).size).toBe(2);
  });

  it("keeps the first occurrence's ID and is stable across runs", () => {
    const url = "https://example.com/";
    const first = altlessImage(url);
    const run = (): PageResult[] => disambiguateFindingIds([page(url, [first, altlessImage(url)])]);

    expect(ids(run())[0]).toBe(first.id);
    expect(ids(run())).toEqual(ids(run()));
  });
});
