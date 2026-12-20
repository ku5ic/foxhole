import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, it, expect, vi } from "vitest";

import lighthouse from "lighthouse";

import {
  runLighthouse,
  failingMetrics,
  mapLighthouseAuditToFinding,
  parseLighthouseResults,
  extractMetrics,
  buildLighthouseConfig,
  type LighthouseAudit,
} from "../../src/runner/lighthouse.js";
import { RunnerError } from "../../src/errors.js";
import { fake } from "../helpers/fake.js";

vi.mock("lighthouse", () => ({ default: vi.fn() }));

const __dirname = fileURLToPath(new URL(".", import.meta.url));

function loadFixture(): ReturnType<typeof parseLighthouseResults> {
  const raw = readFileSync(path.resolve(__dirname, "../fixtures/lighthouse-raw.json"), "utf8");
  return parseLighthouseResults(JSON.parse(raw));
}

// What the mocked lighthouse() resolves to: a result holding only the given fields.
function lighthouseResult(
  lhr: object,
  artifacts: object = {},
): Awaited<ReturnType<typeof lighthouse>> {
  return fake<NonNullable<Awaited<ReturnType<typeof lighthouse>>>>({ lhr, artifacts });
}

const PAGE_URL = "https://example.com";
const ONE_DESKTOP_RUN = {
  checks: ["perf"],
  throttling: "desktop",
  runCount: 1,
  extraHeaders: {},
} as const;

function makeAudit(overrides: Partial<LighthouseAudit> = {}): LighthouseAudit {
  return {
    id: "render-blocking-insight",
    title: "Render-blocking requests",
    description: "Resources are blocking the first paint of your page.",
    score: 0.4,
    scoreDisplayMode: "numeric",
    displayValue: "Potential savings of 560 ms",
    ...overrides,
  };
}

describe("mapLighthouseAuditToFinding - catalog hit", () => {
  it("produces a Finding for a catalogued audit with score 0.4 (major from catalog)", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "render-blocking-insight", score: 0.4 }),
      PAGE_URL,
    );
    expect(finding).not.toBeNull();
    expect(finding?.severity).toBe("major");
    expect(finding?.category).toBe("perf");
  });

  it("uses catalog recommendation for a catalogued audit", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "render-blocking-insight" }),
      PAGE_URL,
    );
    expect(finding?.recommendation).not.toContain("Lighthouse documentation");
  });

  it("produces a Finding for a catalogued audit with score 0.85", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "render-blocking-insight", score: 0.85 }),
      PAGE_URL,
    );
    expect(finding).not.toBeNull();
    expect(finding?.severity).toBe("major");
  });

  it("uses catalog effort for a catalogued audit", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "render-blocking-insight" }),
      PAGE_URL,
    );
    expect(finding?.effort).toBe("medium");
  });
});

describe("mapLighthouseAuditToFinding - scoreDisplayMode filtering", () => {
  it("returns null for notApplicable regardless of score", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ score: null, scoreDisplayMode: "notApplicable" }),
      PAGE_URL,
    );
    expect(finding).toBeNull();
  });

  it("returns null for informative regardless of score", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ score: null, scoreDisplayMode: "informative" }),
      PAGE_URL,
    );
    expect(finding).toBeNull();
  });

  it("returns null for manual regardless of score", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ score: null, scoreDisplayMode: "manual" }),
      PAGE_URL,
    );
    expect(finding).toBeNull();
  });

  it.each([0, 0.5, 0.9])("produces a finding for metricSavings with score %s", (score) => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ score, scoreDisplayMode: "metricSavings" }),
      PAGE_URL,
    );
    expect(finding).not.toBeNull();
  });

  it("returns null for metricSavings with score 1", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ score: 1, scoreDisplayMode: "metricSavings" }),
      PAGE_URL,
    );
    expect(finding).toBeNull();
  });

  it("returns null when scoreDisplayMode is absent", () => {
    const audit: LighthouseAudit = {
      id: "render-blocking-insight",
      title: "Render-blocking requests",
      description: "Resources are blocking the first paint of your page.",
      score: 0.3,
      displayValue: "Potential savings of 560 ms",
    };
    const finding = mapLighthouseAuditToFinding(audit, PAGE_URL);
    expect(finding).toBeNull();
  });

  it("produces a finding for numeric with score below 0.9", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ scoreDisplayMode: "numeric", score: 0.4 }),
      PAGE_URL,
    );
    expect(finding).not.toBeNull();
  });

  it("produces a finding for binary with score 0 (failing)", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "unknown-binary-audit", scoreDisplayMode: "binary", score: 0 }),
      PAGE_URL,
    );
    expect(finding).not.toBeNull();
  });
});

describe("mapLighthouseAuditToFinding - passing audits", () => {
  it("returns null for score >= 0.9 (passing)", () => {
    const finding = mapLighthouseAuditToFinding(makeAudit({ score: 0.95 }), PAGE_URL);
    expect(finding).toBeNull();
  });

  it("returns null for score exactly 0.9", () => {
    const finding = mapLighthouseAuditToFinding(makeAudit({ score: 0.9 }), PAGE_URL);
    expect(finding).toBeNull();
  });
});

describe("mapLighthouseAuditToFinding - catalog miss severity and docs", () => {
  it.each([
    [30, "critical"],
    [10, "major"],
    [0, "minor"],
  ])("takes severity from a category weight of %s", (weight, severity) => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "unknown-audit", score: 0 }),
      PAGE_URL,
      { weight },
    );
    expect(finding?.severity).toBe(severity);
  });

  it("links the audit's own documentation", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({
        id: "unknown-audit",
        description:
          "Slow. [Learn how to fix it](https://developer.chrome.com/docs/lighthouse/performance/unknown-audit/).",
      }),
      PAGE_URL,
    );
    expect(finding?.recommendation).toContain(
      "https://developer.chrome.com/docs/lighthouse/performance/unknown-audit/",
    );
  });
});

function savingsAudit(metricSavings: Record<string, number>): LighthouseAudit {
  return makeAudit({ score: 0.5, scoreDisplayMode: "metricSavings", metricSavings });
}

function metric(id: string, score: number | null): LighthouseAudit {
  return makeAudit({ id, score });
}

describe("mapLighthouseAuditToFinding - severity from savings", () => {
  it("is minor when it saves nothing and every metric it affects passes", () => {
    const finding = mapLighthouseAuditToFinding(savingsAudit({ FCP: 0, LCP: 0 }), PAGE_URL, {
      failing: ["CLS"],
    });
    expect(finding?.severity).toBe("minor");
  });

  it.each([
    ["it saves time on one metric", { FCP: 150, LCP: 0 }, []],
    ["a metric it affects fails", { FCP: 0, LCP: 0 }, ["LCP"]],
    ["Lighthouse estimates no savings for it", {}, []],
  ])("keeps the catalog severity when %s", (_case, metricSavings, failingMetrics) => {
    const finding = mapLighthouseAuditToFinding(savingsAudit(metricSavings), PAGE_URL, {
      failing: failingMetrics,
    });
    expect(finding?.severity).toBe("major");
  });

  it("reads a metric as failing below 0.9 or when it has no score", () => {
    const audits = {
      "first-contentful-paint": metric("first-contentful-paint", 0.9),
      "largest-contentful-paint": metric("largest-contentful-paint", 0.89),
      "cumulative-layout-shift": metric("cumulative-layout-shift", null),
      "total-blocking-time": metric("total-blocking-time", 1),
    };
    expect(failingMetrics(audits)).toEqual(["LCP", "CLS"]);
  });
});

describe("mapLighthouseAuditToFinding - detail", () => {
  it("says which resource the audit means without changing the ID", () => {
    const audit = makeAudit();
    const details = { type: "table", items: [{ url: "https://example.com/app.css" }] };

    const withDetails = mapLighthouseAuditToFinding({ ...audit, details }, PAGE_URL);

    expect(withDetails?.detail).toBe("/app.css");
    expect(withDetails?.id).toBe(mapLighthouseAuditToFinding(audit, PAGE_URL)?.id);
  });
});

describe("mapLighthouseAuditToFinding - explanation", () => {
  it("gives Lighthouse's explanation as the detail when the audit has no details", () => {
    const explanation = "Received an HTML page instead of the llms.txt file.";
    const audit = makeAudit({ id: "llms-txt", score: 0, scoreDisplayMode: "binary", explanation });
    expect(mapLighthouseAuditToFinding(audit, PAGE_URL, { check: "agentic" })?.detail).toBe(
      explanation,
    );
  });

  it("gives a binary audit's display value when Lighthouse explains nothing else", () => {
    const displayValue = "Failed with HTTP status 503";
    const audit = makeAudit({ id: "llms-txt", score: 0, scoreDisplayMode: "binary", displayValue });
    expect(mapLighthouseAuditToFinding(audit, PAGE_URL, { check: "agentic" })?.detail).toBe(
      displayValue,
    );
  });
});

describe("mapLighthouseAuditToFinding - docs link", () => {
  it("takes the docs link from the audit's description, catalogued or not", () => {
    const description =
      "Slow. [Learn more](https://developer.chrome.com/docs/lighthouse/performance/render-blocking-resources/).";
    const catalogued = mapLighthouseAuditToFinding(makeAudit({ description }), PAGE_URL);
    const uncatalogued = mapLighthouseAuditToFinding(
      makeAudit({ id: "unknown-audit", description }),
      PAGE_URL,
    );
    const docsUrl =
      "https://developer.chrome.com/docs/lighthouse/performance/render-blocking-resources/";
    expect(catalogued?.docs_url).toBe(docsUrl);
    expect(uncatalogued?.docs_url).toBe(docsUrl);
  });

  it("gives an audit whose description has no https link none", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ description: "Slow. [Learn more](http://example.com/docs)." }),
      PAGE_URL,
    );
    expect(finding?.docs_url).toBeNull();
  });
});

describe("mapLighthouseAuditToFinding - catalog miss fallback", () => {
  it("uses generic recommendation referencing audit id when not catalogued", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "unknown-audit", score: 0.4 }),
      PAGE_URL,
    );
    expect(finding?.recommendation).toContain("Lighthouse documentation");
    expect(finding?.recommendation).toContain("unknown-audit");
  });

  it("uses audit.title as title when not catalogued", () => {
    const finding = mapLighthouseAuditToFinding(
      makeAudit({ id: "unknown-audit", title: "Custom audit title", score: 0.4 }),
      PAGE_URL,
    );
    expect(finding?.title).toBe("Custom audit title");
  });
});

describe("mapLighthouseAuditToFinding - ID stability", () => {
  it("produces the same ID across two calls for the same audit on the same page", () => {
    const audit = makeAudit({ id: "render-blocking-insight", score: 0.4 });
    const a = mapLighthouseAuditToFinding(audit, PAGE_URL);
    const b = mapLighthouseAuditToFinding(audit, PAGE_URL);
    expect(a?.id).toBe(b?.id);
  });

  it.each(["numeric", "metricSavings"])(
    "produces the same ID for a %s audit even when displayValue changes between runs",
    (scoreDisplayMode) => {
      const base = makeAudit({ scoreDisplayMode, score: 0.4 });
      const runA = mapLighthouseAuditToFinding(
        { ...base, displayValue: "Potential savings of 480 ms" },
        PAGE_URL,
      );
      const runB = mapLighthouseAuditToFinding(
        { ...base, displayValue: "Potential savings of 560 ms" },
        PAGE_URL,
      );
      expect(runA).not.toBeNull();
      expect(runA?.id).toBe(runB?.id);
    },
  );

  it("produces the same ID for an agentic audit whatever HTTP status it names", () => {
    const [first, second] = ["503", "500"].map((status) =>
      mapLighthouseAuditToFinding(
        makeAudit({
          id: "llms-txt",
          score: 0,
          scoreDisplayMode: "binary",
          displayValue: `Failed with HTTP status ${status}`,
        }),
        PAGE_URL,
        { check: "agentic" },
      ),
    );
    expect(first?.id).toBeDefined();
    expect(first?.id).toBe(second?.id);
  });

  it("produces different IDs for the same audit on different pages", () => {
    const audit = makeAudit({ id: "render-blocking-insight", score: 0.4 });
    const a = mapLighthouseAuditToFinding(audit, "https://example.com/a");
    const b = mapLighthouseAuditToFinding(audit, "https://example.com/b");
    expect(a?.id).not.toBe(b?.id);
  });

  it("produces 16-character hex IDs", () => {
    const finding = mapLighthouseAuditToFinding(makeAudit({ score: 0.4 }), PAGE_URL);
    expect(finding?.id).toHaveLength(16);
    expect(finding?.id).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("extractMetrics", () => {
  it("extracts all metrics from fixture audits and categories", () => {
    const { audits, categories } = loadFixture();
    const metrics = extractMetrics(audits, categories);

    expect(metrics.lcp).toBe(3800);
    expect(metrics.fcp).toBe(1800);
    expect(metrics.cls).toBeCloseTo(0.12);
    expect(metrics.ttfb).toBe(180);
    expect(metrics.tbt).toBe(280);
    expect(metrics.fid).toBe(110);
    expect(metrics.performance_score).toBe(71);
    expect(metrics.accessibility_score).toBe(87);
    expect(metrics.bundle_size).toBeNull();
  });

  it("returns nulls for missing audit fields", () => {
    const metrics = extractMetrics({}, {});
    expect(metrics.lcp).toBeNull();
    expect(metrics.fcp).toBeNull();
    expect(metrics.cls).toBeNull();
    expect(metrics.performance_score).toBeNull();
    expect(metrics.accessibility_score).toBeNull();
    expect(metrics.bundle_size).toBeNull();
  });

  it("rounds performance_score and accessibility_score to integers", () => {
    const metrics = extractMetrics(
      {},
      {
        performance: { score: 0.714 },
        accessibility: { score: 0.876 },
      },
    );
    expect(metrics.performance_score).toBe(71);
    expect(metrics.accessibility_score).toBe(88);
  });
});

describe("fixture round-trip", () => {
  it("maps all audits in lighthouse-raw.json without throwing", () => {
    const { audits } = loadFixture();
    expect(() => {
      for (const audit of Object.values(audits)) mapLighthouseAuditToFinding(audit, PAGE_URL);
    }).not.toThrow();
  });

  it("produces well-formed findings only from numeric/binary performance audits below 0.9", () => {
    const { audits } = loadFixture();
    const findings = Object.values(audits)
      .map((a) => mapLighthouseAuditToFinding(a, PAGE_URL))
      .filter((f): f is NonNullable<typeof f> => f !== null);

    expect(findings.length).toBeGreaterThan(0);
    for (const finding of findings) {
      expect(finding.id).toHaveLength(16);
      expect(finding.category).toBe("perf");
      expect(finding.rule_id).toMatch(/^perf\//);
      expect(finding.source).toBeNull();
      expect(finding.wcag).toBeNull();
    }
  });

  it("does not produce findings for notApplicable or informative audits in the fixture", () => {
    const { audits } = loadFixture();
    const nonScoredAudits = Object.values(audits).filter(
      (a) => a.scoreDisplayMode === "notApplicable" || a.scoreDisplayMode === "informative",
    );
    expect(nonScoredAudits.length).toBeGreaterThan(0);
    for (const audit of nonScoredAudits) {
      expect(mapLighthouseAuditToFinding(audit, PAGE_URL)).toBeNull();
    }
  });

  it("does not produce findings for passing audits (score >= 0.9)", () => {
    const { audits } = loadFixture();
    const passingAudits = Object.values(audits).filter(
      (a) =>
        (a.scoreDisplayMode === "binary" || a.scoreDisplayMode === "numeric") &&
        a.score !== null &&
        a.score >= 0.9,
    );
    expect(passingAudits.length).toBeGreaterThan(0);
    for (const audit of passingAudits) {
      expect(mapLighthouseAuditToFinding(audit, PAGE_URL)).toBeNull();
    }
  });
});

describe("buildLighthouseConfig", () => {
  it("desktop preset uses simulate throttling with desktop form factor", () => {
    const config = buildLighthouseConfig("desktop");
    expect(config.formFactor).toBe("desktop");
    expect(config.throttlingMethod).toBe("simulate");
    expect(config.throttling.cpuSlowdownMultiplier).toBe(1);
    expect(config.screenEmulation.mobile).toBe(false);
  });

  it("mobile preset uses simulate throttling with mobile form factor and 4x CPU slowdown", () => {
    const config = buildLighthouseConfig("mobile");
    expect(config.formFactor).toBe("mobile");
    expect(config.throttlingMethod).toBe("simulate");
    expect(config.throttling.cpuSlowdownMultiplier).toBe(4);
    expect(config.screenEmulation.mobile).toBe(true);
  });

  it("none preset uses provided throttling with desktop form factor and no CPU slowdown", () => {
    const config = buildLighthouseConfig("none");
    expect(config.formFactor).toBe("desktop");
    expect(config.throttlingMethod).toBe("provided");
    expect(config.throttling.cpuSlowdownMultiplier).toBe(1);
    expect(config.throttling.rttMs).toBe(0);
    expect(config.screenEmulation.mobile).toBe(false);
  });

  it("desktop preset uses desktopDense4G network values (40ms RTT, 10Mbps)", () => {
    const config = buildLighthouseConfig("desktop");
    expect(config.throttling.rttMs).toBe(40);
    expect(config.throttling.throughputKbps).toBe(10_240);
  });

  it("mobile preset uses mobileSlow4G network values (150ms RTT, ~1.6Mbps)", () => {
    const config = buildLighthouseConfig("mobile");
    expect(config.throttling.rttMs).toBe(150);
    expect(config.throttling.throughputKbps).toBeCloseTo(1638.4);
  });

  it("none preset has desktop screen dimensions (1350x940)", () => {
    const config = buildLighthouseConfig("none");
    expect(config.screenEmulation.width).toBe(1350);
    expect(config.screenEmulation.height).toBe(940);
  });

  it("mobile preset has mobile screen dimensions (412x823)", () => {
    const config = buildLighthouseConfig("mobile");
    expect(config.screenEmulation.width).toBe(412);
    expect(config.screenEmulation.height).toBe(823);
  });
});

describe("parseLighthouseResults", () => {
  const validLhr = {
    audits: {
      "largest-contentful-paint": {
        id: "largest-contentful-paint",
        title: "Largest Contentful Paint",
        description: "LCP measures...",
        score: 0.5,
        scoreDisplayMode: "numeric",
        numericValue: 3200,
      },
    },
    categories: {
      performance: {
        score: 0.6,
        auditRefs: [{ id: "largest-contentful-paint" }],
      },
    },
  };

  it("accepts a valid lhr structure", () => {
    const result = parseLighthouseResults(validLhr);
    expect(result.audits["largest-contentful-paint"]).toBeDefined();
    expect(result.categories["performance"]).toBeDefined();
  });

  it("accepts empty audits and categories records", () => {
    const result = parseLighthouseResults({ audits: {}, categories: {} });
    expect(result.audits).toEqual({});
    expect(result.categories).toEqual({});
  });

  it("throws RunnerError when audits field is missing", () => {
    expect(() => parseLighthouseResults({ categories: {} })).toThrow(RunnerError);
  });

  it("throws RunnerError when categories field is missing", () => {
    expect(() => parseLighthouseResults({ audits: {} })).toThrow(RunnerError);
  });

  it("throws RunnerError when lhr is null", () => {
    expect(() => parseLighthouseResults(null)).toThrow(RunnerError);
  });

  it("throws RunnerError when an audit entry is missing title", () => {
    const bad = {
      audits: { lcp: { id: "lcp", description: "x", score: 0.5 } },
      categories: {},
    };
    expect(() => parseLighthouseResults(bad)).toThrow(RunnerError);
  });
});

describe("runLighthouse", () => {
  it("rejects with a RunnerError when Lighthouse reports a runtime error", async () => {
    const { audits, categories } = loadFixture();
    const runtimeError = { code: "NO_FCP", message: "The page did not paint any content." };
    vi.mocked(lighthouse).mockResolvedValue(lighthouseResult({ audits, categories, runtimeError }));

    await expect(runLighthouse(PAGE_URL, 9222, ONE_DESKTOP_RUN)).rejects.toThrow(
      new RunnerError("Lighthouse runtime error NO_FCP: The page did not paint any content."),
    );
  });

  it("returns findings when Lighthouse reports no runtime error", async () => {
    const { audits, categories } = loadFixture();
    vi.mocked(lighthouse).mockResolvedValue(lighthouseResult({ audits, categories }));

    const result = await runLighthouse(PAGE_URL, 9222, ONE_DESKTOP_RUN);

    expect(result.findings.length).toBeGreaterThan(0);
  });

  it("reports a performance audit that a later category lists too, and no other category's", async () => {
    const { audits, categories } = loadFixture();
    const agentic = { score: 0.5, auditRefs: [{ id: "cumulative-layout-shift", weight: 1 }] };
    vi.mocked(lighthouse).mockResolvedValue(
      lighthouseResult({ audits, categories: { ...categories, "agentic-browsing": agentic } }),
    );

    const result = await runLighthouse(PAGE_URL, 9222, ONE_DESKTOP_RUN);

    const ruleIds = result.findings.map((finding) => finding.rule_id);
    const performanceIds = categories["performance"]?.auditRefs.map((ref) => `perf/${ref.id}`);
    expect(ruleIds).toContain("perf/cumulative-layout-shift");
    expect(performanceIds).toEqual(expect.arrayContaining(ruleIds));
  });

  it("reports the agentic category's failed audits apart from perf, without layout shift", async () => {
    const { audits, categories } = loadFixture();
    const llmsTxt = makeAudit({ id: "llms-txt", score: 0, scoreDisplayMode: "binary" });
    const auditRefs = [
      { id: "llms-txt", weight: 1 },
      { id: "cumulative-layout-shift", weight: 1 },
    ];
    vi.mocked(lighthouse).mockResolvedValue(
      lighthouseResult({
        audits: { ...audits, "llms-txt": llmsTxt },
        categories: { ...categories, "agentic-browsing": { score: 0.5, auditRefs } },
      }),
    );

    const result = await runLighthouse(PAGE_URL, 9222, {
      ...ONE_DESKTOP_RUN,
      checks: ["perf", "agentic"],
    });

    expect(result.agenticFindings).toMatchObject([
      { rule_id: "agentic/llms-txt", category: "agentic" },
    ]);
    expect(result.findings.map((finding) => finding.rule_id)).not.toContain("perf/llms-txt");
  });

  it.each([
    [["perf"], ["performance", "accessibility"]],
    [["agentic"], ["agentic-browsing"]],
    [
      ["perf", "agentic"],
      ["performance", "accessibility", "agentic-browsing"],
    ],
  ] as const)("asks Lighthouse only for the categories %j needs", async (checks, categoryIds) => {
    const { audits, categories } = loadFixture();
    vi.mocked(lighthouse).mockClear();
    vi.mocked(lighthouse).mockResolvedValue(lighthouseResult({ audits, categories }));

    await runLighthouse(PAGE_URL, 9222, { ...ONE_DESKTOP_RUN, checks });

    expect(vi.mocked(lighthouse).mock.calls[0]?.[1]?.onlyCategories).toEqual(categoryIds);
  });

  it("runs Lighthouse once per requested run and reports the median run", async () => {
    // FCP, TTI and LCP per run; the median FCP (1500) and TTI (3000) both belong to run b.
    const runs = [
      { fcp: 1000, tti: 2000, lcp: 1111 },
      { fcp: 1500, tti: 3000, lcp: 2222 },
      { fcp: 2600, tti: 5200, lcp: 3333 },
    ];
    for (const run of runs) {
      const { audits, categories } = loadFixture();
      vi.mocked(lighthouse).mockResolvedValueOnce(
        lighthouseResult({
          categories,
          audits: {
            ...audits,
            "first-contentful-paint": {
              ...audits["first-contentful-paint"],
              numericValue: run.fcp,
            },
            interactive: {
              ...audits["first-contentful-paint"],
              id: "interactive",
              numericValue: run.tti,
            },
            "largest-contentful-paint": {
              ...audits["largest-contentful-paint"],
              numericValue: run.lcp,
            },
          },
        }),
      );
    }

    const result = await runLighthouse(PAGE_URL, 9222, { ...ONE_DESKTOP_RUN, runCount: 3 });

    expect(lighthouse).toHaveBeenCalledTimes(3);
    expect(result.metrics.lcp).toBe(2222);
  });
});

async function runAgentic(
  audit: LighthouseAudit,
  manifest?: object,
): ReturnType<typeof runLighthouse> {
  vi.mocked(lighthouse).mockResolvedValueOnce(
    lighthouseResult(
      {
        audits: { [audit.id]: audit },
        categories: {
          "agentic-browsing": { score: 0, auditRefs: [{ id: audit.id, weight: 1 }] },
        },
      },
      { AgentResourceDiscovery: manifest },
    ),
  );
  return runLighthouse(PAGE_URL, 9222, { ...ONE_DESKTOP_RUN, checks: ["agentic"] });
}

describe("runLighthouse - agentic audits", () => {
  const brokenManifest = makeAudit({ id: "ard-schema", score: 0, scoreDisplayMode: "binary" });
  const htmlPage = "\n<!doctype html><title>App</title>";
  const deadLink = { source: "htmlLink", url: "https://example.com/ard.json", status: 404 };

  it.each(["wellKnown", "legacyWellKnown"])(
    "reports no manifest when the probed %s path answers with the app's HTML",
    async (discoverySource) => {
      const { agenticFindings } = await runAgentic(brokenManifest, {
        discoverySource,
        content: htmlPage,
        failedSources: [],
      });
      expect(agenticFindings).toEqual([]);
    },
  );

  it.each([
    [
      "a linked manifest that is HTML",
      { discoverySource: "htmlLink", content: htmlPage, failedSources: [] },
    ],
    [
      "a dead link behind a probed HTML page",
      { discoverySource: "wellKnown", content: htmlPage, failedSources: [deadLink] },
    ],
    [
      "a probed manifest that is malformed JSON",
      { discoverySource: "wellKnown", content: "{", failedSources: [] },
    ],
    [
      "a probed path that loads nothing",
      { discoverySource: "wellKnown", content: null, failedSources: [] },
    ],
  ])("still reports %s", async (_case, manifest) => {
    const { agenticFindings } = await runAgentic(brokenManifest, manifest);
    expect(agenticFindings).toMatchObject([{ rule_id: "agentic/ard-schema" }]);
  });

  it.each([
    ["llms-txt", [{ rule_id: "agentic/llms-txt", message: "LlmsTxt gatherer failed" }]],
    ["webmcp-form-coverage", []],
  ])(
    "lists %s among the audits it could not run only when foxhole reports it",
    async (id, errors) => {
      const { agenticErrors, agenticFindings } = await runAgentic(
        makeAudit({
          id,
          score: null,
          scoreDisplayMode: "error",
          errorMessage: "LlmsTxt gatherer failed",
        }),
      );
      expect(agenticErrors).toEqual(errors);
      expect(agenticFindings).toEqual([]);
    },
  );
});
