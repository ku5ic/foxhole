import { describe, it, expect, vi } from "vitest";
import type { Mock } from "vitest";
import type { Page, Response as PlaywrightResponse } from "playwright";

import {
  analyzeBundle,
  buildBundleFindings,
  classifyByContent,
  classifyResource,
  detectFramework,
  filterNomoduleResources,
  hasPathExtension,
  measureResourceSize,
  measureJsWithClassification,
  sanitizeResourceUrl,
  watchBundleResources,
  type ResourceInfo,
} from "../../src/runner/bundle.js";
import type { MapFetchContext } from "../../src/runner/source-map.js";
import type { Finding } from "../../src/types/index.js";
import { fake } from "../helpers/fake.js";
import { stubLog } from "../helpers/log.js";

const PAGE_URL = "https://example.com";

const KB = 1024;
const MB = 1024 * KB;

function makeResponse(
  headerMap: Record<string, string>,
  bodyBytes: number,
): { headers: () => Record<string, string>; body: () => Promise<Buffer> } {
  return {
    headers: (): Record<string, string> => headerMap,
    body: (): Promise<Buffer> => Promise.resolve(Buffer.alloc(bodyBytes)),
  };
}

function unreadResponse(headerMap: Record<string, string>): {
  headers: () => Record<string, string>;
  body: Mock<() => Promise<Buffer>>;
} {
  return {
    headers: (): Record<string, string> => headerMap,
    body: vi.fn((): Promise<Buffer> => Promise.resolve(Buffer.alloc(0))),
  };
}

// The one finding for ruleId from JS resources alone, as most bundle cases need.
function findJsFinding(ruleId: string, jsResources: ResourceInfo[]): Finding | undefined {
  return buildBundleFindings(jsResources, [], [], PAGE_URL).find((f) => f.rule_id === ruleId);
}

function jsResource(url: string, sizeBytes: number): ResourceInfo {
  return { url, size: sizeBytes };
}

function cssResource(sizeBytes: number): ResourceInfo {
  return { url: "https://example.com/a.css", size: sizeBytes };
}

describe("total-js-size rule", () => {
  it("produces no finding when total JS is under 500 KB", () => {
    const findings = buildBundleFindings(
      [jsResource("https://example.com/a.js", 400 * KB)],
      [],
      [],
      PAGE_URL,
    );
    expect(findings.filter((f) => f.rule_id === "bundle/total-js-size")).toHaveLength(0);
  });

  it("produces a finding when total JS exceeds 500 KB", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/a.js", 501 * KB),
    ]);
    expect(match).toBeDefined();
    expect(match?.severity).toBe("major");
    expect(match?.category).toBe("bundle");
  });

  it("uses catalog title", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/a.js", 501 * KB),
    ]);
    expect(match?.title).toBe("Total JavaScript transfer size exceeds 500 KB");
  });

  it("sums multiple JS resources for the threshold check", () => {
    const findings = buildBundleFindings(
      [
        jsResource("https://example.com/a.js", 300 * KB),
        jsResource("https://example.com/b.js", 250 * KB),
      ],
      [],
      [],
      PAGE_URL,
    );
    expect(findings.filter((f) => f.rule_id === "bundle/total-js-size")).toHaveLength(1);
  });

  it("produces a stable ID across two calls with the same inputs", () => {
    const resources = [jsResource("https://example.com/a.js", 600 * KB)];
    const a = buildBundleFindings(resources, [], [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/total-js-size",
    );
    const b = buildBundleFindings(resources, [], [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/total-js-size",
    );
    expect(a?.id).toBe(b?.id);
    expect(a?.id).toHaveLength(16);
    expect(a?.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("produces the same ID even when the measured total changes between runs", () => {
    const run1 = buildBundleFindings(
      [jsResource("https://example.com/a.js", 600 * KB)],
      [],
      [],
      PAGE_URL,
    ).find((f) => f.rule_id === "bundle/total-js-size");
    const run2 = buildBundleFindings(
      [jsResource("https://example.com/a.js", 700 * KB)],
      [],
      [],
      PAGE_URL,
    ).find((f) => f.rule_id === "bundle/total-js-size");
    expect(run1?.id).toBe(run2?.id);
  });

  it("includes framework/app byte breakdown in description when framework bytes are present", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/_next/static/chunks/framework-abc.js", 400 * KB),
      jsResource("https://example.com/assets/app-abc.js", 200 * KB),
    ]);
    expect(match?.description).toContain("framework");
    expect(match?.description).toContain("application");
  });

  it("omits the breakdown when no framework bytes are present", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/assets/a.js", 300 * KB),
      jsResource("https://example.com/assets/b.js", 250 * KB),
    ]);
    expect(match?.description).not.toContain("framework");
  });

  it("carries kind: null regardless of resource mix", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/_next/static/chunks/framework-abc.js", 600 * KB),
    ]);
    expect(match?.kind).toBeNull();
  });

  it("shows exact KB values in the framework/app breakdown", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/_next/static/chunks/framework-abc.js", 400 * KB),
      jsResource("https://example.com/assets/app-abc.js", 200 * KB),
    ]);
    expect(match?.description).toContain("400.0 KB Next.js framework");
    expect(match?.description).toContain("200.0 KB application");
  });

  it("names the detected framework and states the gap when chunks are hashed (Turbopack-style)", () => {
    // Turbopack production builds emit fully-hashed chunk names with no framework prefix;
    // classifyResource returns application for all of them, but /_next/ presence identifies Next.js.
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/_next/static/chunks/0z_s30ati0q4r.js", 400 * KB),
      jsResource("https://example.com/_next/static/chunks/page-abc123.js", 200 * KB),
    ]);
    expect(match?.description).toContain("Next.js");
    expect(match?.description).toContain("breakdown is not available");
    expect(match?.description).not.toContain("framework,");
  });

  it("does not use the gap sentence when per-chunk framework bytes are already measured", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/_next/static/chunks/framework-abc.js", 400 * KB),
      jsResource("https://example.com/_next/static/chunks/page-abc123.js", 200 * KB),
    ]);
    expect(match?.description).not.toContain("breakdown is not available");
    expect(match?.description).toContain("400.0 KB Next.js framework");
  });

  it("uses the plain description for a non-framework app (no root pattern match, no framework bytes)", () => {
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/assets/app.abc123.js", 400 * KB),
      jsResource("https://example.com/assets/vendor.abc123.js", 200 * KB),
    ]);
    expect(match?.description).not.toContain("breakdown is not available");
    expect(match?.description).not.toContain("Detected");
    expect(match?.description).toContain("which exceeds the 500 KB threshold");
  });
});

describe("large-javascript-chunk rule", () => {
  it("produces no finding when every JS resource is under 200 KB", () => {
    const findings = buildBundleFindings(
      [jsResource("https://example.com/a.js", 150 * KB)],
      [],
      [],
      PAGE_URL,
    );
    expect(findings.filter((f) => f.rule_id === "bundle/large-javascript-chunk")).toHaveLength(0);
  });

  it("produces one finding per oversized JS resource", () => {
    const findings = buildBundleFindings(
      [
        jsResource("https://example.com/a.js", 250 * KB),
        jsResource("https://example.com/b.js", 300 * KB),
        jsResource("https://example.com/small.js", 100 * KB),
      ],
      [],
      [],
      PAGE_URL,
    );
    const chunks = findings.filter((f) => f.rule_id === "bundle/large-javascript-chunk");
    expect(chunks).toHaveLength(2);
  });

  it("uses catalog title", () => {
    const match = findJsFinding("bundle/large-javascript-chunk", [
      jsResource("https://example.com/a.js", 250 * KB),
    ]);
    expect(match?.title).toBe("Single JavaScript resource exceeds 200 KB");
  });

  it("sanitizes the resource URL in the description", () => {
    const match = findJsFinding("bundle/large-javascript-chunk", [
      jsResource("https://example.com/assets/main.js?v=abc123", 250 * KB),
    ]);
    expect(match?.description).not.toContain("?v=abc123");
    expect(match?.description).toContain("/assets/main.js");
  });

  it("produces distinct IDs for distinct resource URLs", () => {
    const findings = buildBundleFindings(
      [
        jsResource("https://example.com/a.js", 250 * KB),
        jsResource("https://example.com/b.js", 250 * KB),
      ],
      [],
      [],
      PAGE_URL,
    );
    const chunks = findings.filter((f) => f.rule_id === "bundle/large-javascript-chunk");
    expect(chunks[0]?.id).not.toBe(chunks[1]?.id);
  });

  it("produces a stable ID across two calls", () => {
    const resources = [jsResource("https://example.com/main.js", 250 * KB)];
    const a = buildBundleFindings(resources, [], [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/large-javascript-chunk",
    );
    const b = buildBundleFindings(resources, [], [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/large-javascript-chunk",
    );
    expect(a?.id).toBe(b?.id);
  });

  it("keeps its ID when a --build run serves the page on another port", () => {
    const [first, second] = [5000, 6000].map((port) => {
      const origin = `http://127.0.0.1:${String(port)}`;
      return buildBundleFindings(
        [jsResource(`${origin}/assets/main.js`, 250 * KB)],
        [],
        [],
        `${origin}/index.html`,
      ).find((f) => f.rule_id === "bundle/large-javascript-chunk");
    });
    expect(first?.id).toBe(second?.id);
  });

  it("sets kind to framework for a Next.js framework chunk", () => {
    const match = findJsFinding("bundle/large-javascript-chunk", [
      jsResource("https://example.com/_next/static/chunks/framework-abc123.js", 250 * KB),
    ]);
    expect(match?.kind).toBe("framework");
  });

  it("uses the framework recommendation for a framework chunk", () => {
    const match = findJsFinding("bundle/large-javascript-chunk", [
      jsResource("https://example.com/_next/static/chunks/framework-abc123.js", 250 * KB),
    ]);
    expect(match?.recommendation).toContain("framework chunk");
  });

  it("sets kind to application for a non-framework chunk", () => {
    const match = findJsFinding("bundle/large-javascript-chunk", [
      jsResource("https://example.com/assets/app-abc123.js", 250 * KB),
    ]);
    expect(match?.kind).toBe("application");
  });

  it("uses the standard recommendation for an application chunk", () => {
    const match = findJsFinding("bundle/large-javascript-chunk", [
      jsResource("https://example.com/assets/app-abc123.js", 250 * KB),
    ]);
    expect(match?.recommendation).not.toContain("framework chunk");
  });
});

describe("total-css-size rule", () => {
  it("produces no finding when total CSS is under 100 KB", () => {
    const findings = buildBundleFindings([], [cssResource(80 * KB)], [], PAGE_URL);
    expect(findings.filter((f) => f.rule_id === "bundle/total-css-size")).toHaveLength(0);
  });

  it("produces a finding when total CSS exceeds 100 KB", () => {
    const findings = buildBundleFindings([], [cssResource(101 * KB)], [], PAGE_URL);
    const match = findings.find((f) => f.rule_id === "bundle/total-css-size");
    expect(match).toBeDefined();
    expect(match?.severity).toBe("minor");
  });

  it("uses catalog title", () => {
    const findings = buildBundleFindings([], [cssResource(101 * KB)], [], PAGE_URL);
    const match = findings.find((f) => f.rule_id === "bundle/total-css-size");
    expect(match?.title).toBe("Total CSS transfer size exceeds 100 KB");
  });

  it("produces a stable ID across two calls", () => {
    const resources = [cssResource(150 * KB)];
    const a = buildBundleFindings([], resources, [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/total-css-size",
    );
    const b = buildBundleFindings([], resources, [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/total-css-size",
    );
    expect(a?.id).toBe(b?.id);
  });

  it("produces the same ID even when the measured total changes between runs", () => {
    const run1 = buildBundleFindings([], [cssResource(150 * KB)], [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/total-css-size",
    );
    const run2 = buildBundleFindings([], [cssResource(200 * KB)], [], PAGE_URL).find(
      (f) => f.rule_id === "bundle/total-css-size",
    );
    expect(run1?.id).toBe(run2?.id);
  });
});

describe("insecure-resource rule", () => {
  it("produces no finding for HTTPS resources", () => {
    const findings = buildBundleFindings([], [], [], PAGE_URL);
    expect(findings.filter((f) => f.rule_id === "bundle/insecure-resource")).toHaveLength(0);
  });

  it("produces a finding for each HTTP resource", () => {
    const findings = buildBundleFindings(
      [],
      [],
      ["http://cdn.example.com/script.js", "http://cdn.example.com/style.css"],
      PAGE_URL,
    );
    expect(findings.filter((f) => f.rule_id === "bundle/insecure-resource")).toHaveLength(2);
  });

  it.each([
    ["an http page", "http://example.com/", "http://cdn.example.com/script.js"],
    ["127.0.0.1", PAGE_URL, "http://127.0.0.1:8080/script.js"],
    ["localhost", PAGE_URL, "http://localhost:8080/script.js"],
    ["::1", PAGE_URL, "http://[::1]:8080/script.js"],
  ])("produces no finding for an HTTP resource on %s", (_case, pageUrl, resourceUrl) => {
    const findings = buildBundleFindings([], [], [resourceUrl], pageUrl);
    expect(findings.filter((f) => f.rule_id === "bundle/insecure-resource")).toHaveLength(0);
  });

  it("flags a public host whose name contains localhost", () => {
    const findings = buildBundleFindings([], [], ["http://localhost.example.com/a.js"], PAGE_URL);
    expect(findings.filter((f) => f.rule_id === "bundle/insecure-resource")).toHaveLength(1);
  });

  it("uses catalog title and critical severity", () => {
    const findings = buildBundleFindings([], [], ["http://cdn.example.com/script.js"], PAGE_URL);
    const match = findings.find((f) => f.rule_id === "bundle/insecure-resource");
    expect(match?.title).toBe("Resource loaded over insecure HTTP");
    expect(match?.severity).toBe("critical");
  });

  it("sanitizes the resource URL in the description", () => {
    const findings = buildBundleFindings(
      [],
      [],
      ["http://cdn.example.com/script.js?token=secret"],
      PAGE_URL,
    );
    const match = findings.find((f) => f.rule_id === "bundle/insecure-resource");
    expect(match?.description).not.toContain("token=secret");
    expect(match?.description).toContain("/script.js");
  });

  it("produces a stable ID across two calls", () => {
    const httpResources = ["http://cdn.example.com/script.js"];
    const a = buildBundleFindings([], [], httpResources, PAGE_URL).find(
      (f) => f.rule_id === "bundle/insecure-resource",
    );
    const b = buildBundleFindings([], [], httpResources, PAGE_URL).find(
      (f) => f.rule_id === "bundle/insecure-resource",
    );
    expect(a?.id).toBe(b?.id);
    expect(a?.id).toHaveLength(16);
    expect(a?.id).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("sanitizeResourceUrl", () => {
  it("strips query string", () => {
    expect(sanitizeResourceUrl("https://example.com/a.js?v=123")).toBe("/a.js");
  });

  it("strips fragment", () => {
    expect(sanitizeResourceUrl("https://example.com/a.js#section")).toBe("/a.js");
  });

  it("strips origin, keeping only the path", () => {
    expect(sanitizeResourceUrl("https://cdn.example.com/assets/main.js")).toBe("/assets/main.js");
  });

  it("truncates paths over 200 characters", () => {
    const longPath = "/assets/" + "a".repeat(300) + ".js";
    const result = sanitizeResourceUrl(`https://example.com${longPath}`);
    expect(result.length).toBeLessThanOrEqual(200);
  });

  it("handles non-parseable URLs without throwing", () => {
    expect(() => sanitizeResourceUrl("not-a-url")).not.toThrow();
  });
});

describe("hasPathExtension (BUN-2)", () => {
  it("detects .js extension in a clean URL", () => {
    expect(hasPathExtension("https://example.com/main.js", ".js")).toBe(true);
  });

  it("ignores .js in query string -- uses pathname only", () => {
    expect(hasPathExtension("https://example.com/loader?bundle=main.js", ".js")).toBe(false);
  });

  it("detects .css extension in a URL with query params", () => {
    expect(hasPathExtension("https://example.com/style.css?v=1234", ".css")).toBe(true);
  });

  it("returns false for a non-matching extension", () => {
    expect(hasPathExtension("https://example.com/image.png", ".js")).toBe(false);
  });

  it("handles non-parseable URLs without throwing", () => {
    expect(() => hasPathExtension("not-a-url.js", ".js")).not.toThrow();
  });
});

describe("classifyResource", () => {
  it("classifies a Next.js framework chunk as framework (production)", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/framework-abc123.js")).toBe(
      "framework",
    );
  });

  it("classifies a Next.js framework chunk as framework (dev, no hash)", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/framework.js")).toBe(
      "framework",
    );
  });

  it("classifies a Next.js main entry as framework", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/main-abc123.js")).toBe(
      "framework",
    );
  });

  it("classifies a Next.js app shell as framework", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/pages/_app-abc123.js")).toBe(
      "framework",
    );
  });

  it("classifies a Next.js webpack runtime as framework (production)", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/webpack-abc123.js")).toBe(
      "framework",
    );
  });

  it("classifies a Next.js webpack runtime as framework (dev, no hash)", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/webpack.js")).toBe(
      "framework",
    );
  });

  it("classifies a CRA runtime-main chunk as framework", () => {
    expect(classifyResource("https://example.com/static/js/runtime-main.abc123.js")).toBe(
      "framework",
    );
  });

  it("classifies a Vite pre-bundled dep as framework", () => {
    expect(classifyResource("https://example.com/node_modules/.vite/deps/react-dom.js")).toBe(
      "framework",
    );
  });

  it("classifies a Vite vendor split chunk as framework", () => {
    expect(classifyResource("https://example.com/assets/vendor-abc123.js")).toBe("framework");
  });

  it("classifies a Next.js react-prefixed app chunk as application (not framework)", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/react-abc123.js")).toBe(
      "application",
    );
  });

  it("classifies a Nuxt 3 runtime entry as framework", () => {
    expect(classifyResource("https://example.com/_nuxt/entry.abc123.js")).toBe("framework");
  });

  it("classifies Nuxt 3 build metadata as framework", () => {
    expect(classifyResource("https://example.com/_nuxt/builds/meta.abc123.js")).toBe("framework");
  });

  it("classifies a SvelteKit framework boot file as framework", () => {
    expect(classifyResource("https://example.com/_app/immutable/entry/start.abc123.js")).toBe(
      "framework",
    );
  });

  it("classifies a SvelteKit Vite runtime shim as framework", () => {
    expect(classifyResource("https://example.com/_app/immutable/start-abc123.js")).toBe(
      "framework",
    );
  });

  it("classifies a Gatsby / webpack runtime chunk as framework", () => {
    expect(classifyResource("https://example.com/webpack-runtime-abc123.js")).toBe("framework");
  });

  it("classifies a Remix client entry as framework", () => {
    expect(classifyResource("https://example.com/build/entry.client-abc123.js")).toBe("framework");
  });

  it("does not classify a SvelteKit page node as framework", () => {
    expect(classifyResource("https://example.com/_app/immutable/nodes/0.abc123.js")).toBe(
      "application",
    );
  });

  it("classifies an application chunk as application", () => {
    expect(classifyResource("https://example.com/_next/static/chunks/pages/index-abc.js")).toBe(
      "application",
    );
  });

  it("classifies a generic app bundle as application", () => {
    expect(classifyResource("https://example.com/assets/main.abc123.js")).toBe("application");
  });

  it("uses the path only -- query strings do not affect classification", () => {
    expect(
      classifyResource("https://example.com/_next/static/chunks/framework-abc123.js?v=1"),
    ).toBe("framework");
  });

  it("classifies the Vite dev HMR client as framework", () => {
    expect(classifyResource("https://example.com/@vite/client")).toBe("framework");
  });

  it("classifies the Vite env module as framework", () => {
    expect(classifyResource("https://example.com/@vite/env")).toBe("framework");
  });

  it("classifies the Vite React Fast Refresh runtime as framework", () => {
    expect(classifyResource("https://example.com/@react-refresh")).toBe("framework");
  });

  it("classifies a SvelteKit dev server internal module as framework", () => {
    expect(classifyResource("https://example.com/@sveltejs/kit/src/runtime/client/app.js")).toBe(
      "framework",
    );
  });
});

describe("detectFramework", () => {
  it("returns 'Next.js' for a Next.js URL", () => {
    expect(detectFramework(["https://example.com/_next/static/chunks/framework-abc.js"])).toBe(
      "Next.js",
    );
  });

  it("returns 'Next.js' for a Turbopack-style fully-hashed chunk (no framework prefix)", () => {
    expect(detectFramework(["https://example.com/_next/static/chunks/0z_s30ati0q4r.js"])).toBe(
      "Next.js",
    );
  });

  it("returns 'Nuxt' for a Nuxt 3 resource URL", () => {
    expect(detectFramework(["https://example.com/_nuxt/entry.abc123.js"])).toBe("Nuxt");
  });

  it("returns 'SvelteKit' for a SvelteKit resource URL", () => {
    expect(detectFramework(["https://example.com/_app/immutable/nodes/0.abc123.js"])).toBe(
      "SvelteKit",
    );
  });

  it("returns null for a generic non-framework app", () => {
    expect(
      detectFramework([
        "https://example.com/assets/main.abc.js",
        "https://example.com/assets/vendor.abc.js",
      ]),
    ).toBeNull();
  });

  it("returns null for an empty URL list", () => {
    expect(detectFramework([])).toBeNull();
  });

  it("returns the framework whose pattern is listed first when multiple frameworks are present", () => {
    // Pattern order in FRAMEWORK_ROOT_PATTERNS determines the winner, not URL load order.
    // /_next/ is listed before /_nuxt/, so Next.js wins regardless of which URL appears first.
    const result = detectFramework([
      "https://example.com/_nuxt/entry.abc.js",
      "https://example.com/_next/static/chunks/abc.js",
    ]);
    expect(result).toBe("Next.js");
  });

  it("ignores query strings when matching", () => {
    expect(detectFramework(["https://example.com/_next/static/chunks/abc.js?v=1"])).toBe("Next.js");
  });

  it("finds a match in the second URL when the first does not match", () => {
    expect(
      detectFramework([
        "https://example.com/assets/vendor.abc.js",
        "https://example.com/_next/static/chunks/page.abc.js",
      ]),
    ).toBe("Next.js");
  });

  it("returns 'Astro' for an Astro resource URL", () => {
    expect(detectFramework(["https://example.com/_astro/client.abc123.js"])).toBe("Astro");
  });

  it("returns 'Vite' for a standalone Vite app dev URL", () => {
    expect(detectFramework(["https://example.com/@vite/client"])).toBe("Vite");
  });

  it("returns 'SvelteKit' not 'Vite' when SvelteKit URLs coexist with Vite dev URLs", () => {
    // SvelteKit dev serves both /_app/immutable/ and /@vite/ URLs; the more specific framework
    // pattern wins because detectFramework checks patterns in priority order, not URL load order.
    const result = detectFramework([
      "https://example.com/@vite/client",
      "https://example.com/_app/immutable/entry/start.abc123.js",
    ]);
    expect(result).toBe("SvelteKit");
  });
});

describe("classifyByContent", () => {
  it("returns 'framework' for a body containing the React error-link prefix", () => {
    expect(classifyByContent("...Minified React error #321;...")).toBe("framework");
  });

  it("returns 'framework' for a body containing the React internal sentinel", () => {
    expect(classifyByContent("e.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=t")).toBe(
      "framework",
    );
  });

  it("returns 'framework' for a body containing the Vue 3 app property key", () => {
    expect(classifyByContent("container.__vue_app__=app")).toBe("framework");
  });

  it("returns 'framework' for a body containing the SvelteKit runtime prefix", () => {
    expect(classifyByContent("window.__sveltekit_abc123={}")).toBe("framework");
  });

  it("returns null for generic application code with no framework signature", () => {
    expect(classifyByContent('function greet(name){return"Hello "+name}export{greet}')).toBeNull();
  });

  it("returns null for a body that contains 'react' but not a framework signature", () => {
    // The string 'react' alone is not a signature; only the specific error-link prefix is.
    expect(classifyByContent('var react=require("react")')).toBeNull();
  });

  it("returns null for an empty string", () => {
    expect(classifyByContent("")).toBeNull();
  });
});

describe("buildBundleFindings with pre-classified kind", () => {
  it("counts a pre-classified framework chunk toward frameworkBytes in the total-JS description", () => {
    // Simulates the content-classification path: a hashed Next.js chunk that
    // classifyByContent identified as framework is passed in with kind: 'framework'.
    const match = findJsFinding("bundle/total-js-size", [
      {
        url: "https://example.com/_next/static/chunks/0z_s30ati0q4r.js",
        size: 400 * KB,
        kind: "framework",
      },
      {
        url: "https://example.com/_next/static/chunks/page-abc123.js",
        size: 200 * KB,
        kind: "application",
      },
    ]);
    expect(match?.description).toContain("400.0 KB Next.js framework");
    expect(match?.description).toContain("200.0 KB application");
    expect(match?.description).not.toContain("breakdown is not available");
  });

  it("tags an oversized pre-classified framework chunk as kind framework with the framework recommendation", () => {
    const match = findJsFinding("bundle/large-javascript-chunk", [
      {
        url: "https://example.com/_next/static/chunks/0z_s30ati0q4r.js",
        size: 250 * KB,
        kind: "framework",
      },
    ]);
    expect(match?.kind).toBe("framework");
    expect(match?.recommendation).toContain("framework chunk");
  });

  it("falls back to URL classification when kind is absent", () => {
    // ResourceInfo without kind -- the URL-pattern path still produces the breakdown.
    const match = findJsFinding("bundle/total-js-size", [
      jsResource("https://example.com/_next/static/chunks/framework-abc.js", 350 * KB),
      jsResource("https://example.com/_next/static/chunks/page-abc.js", 200 * KB),
    ]);
    expect(match?.description).toContain("350.0 KB Next.js framework");
    expect(match?.description).toContain("200.0 KB application");
  });
});

describe("filterNomoduleResources", () => {
  it("returns the original array unchanged when nomoduleUrls is empty", () => {
    const resources = [
      jsResource("https://example.com/a.js", 300 * KB),
      jsResource("https://example.com/b.js", 200 * KB),
    ];
    expect(filterNomoduleResources(resources, new Set())).toBe(resources);
  });

  it("removes a resource whose URL is in the nomodule set", () => {
    const resources = [
      jsResource("https://example.com/main.js", 400 * KB),
      jsResource("https://example.com/polyfills-abc123.js", 110 * KB),
    ];
    const result = filterNomoduleResources(
      resources,
      new Set(["https://example.com/polyfills-abc123.js"]),
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.url).toBe("https://example.com/main.js");
  });

  it("removes all resources when every URL is in the nomodule set", () => {
    const resources = [jsResource("https://example.com/polyfills-abc123.js", 110 * KB)];
    const result = filterNomoduleResources(
      resources,
      new Set(["https://example.com/polyfills-abc123.js"]),
    );
    expect(result).toHaveLength(0);
  });

  it("keeps resources whose URLs are not in the nomodule set", () => {
    const resources = [
      jsResource("https://example.com/chunk-a.js", 300 * KB),
      jsResource("https://example.com/chunk-b.js", 250 * KB),
    ];
    const result = filterNomoduleResources(
      resources,
      new Set(["https://example.com/polyfills-abc123.js"]),
    );
    expect(result).toHaveLength(2);
  });

  it("a nomodule polyfill does not push total JS over the threshold after filtering", () => {
    const resources = [
      jsResource("https://example.com/framework.js", 420 * KB),
      jsResource("https://example.com/polyfills-abc123.js", 110 * KB),
    ];
    const nomodule = new Set(["https://example.com/polyfills-abc123.js"]);
    const filtered = filterNomoduleResources(resources, nomodule);
    const findings = buildBundleFindings(filtered, [], [], PAGE_URL);
    expect(findings.filter((f) => f.rule_id === "bundle/total-js-size")).toHaveLength(0);
  });

  it("a nomodule polyfill is also excluded from the large-chunk check", () => {
    const resources = [jsResource("https://example.com/polyfills-abc123.js", 210 * KB)];
    const nomodule = new Set(["https://example.com/polyfills-abc123.js"]);
    const filtered = filterNomoduleResources(resources, nomodule);
    const findings = buildBundleFindings(filtered, [], [], PAGE_URL);
    expect(findings.filter((f) => f.rule_id === "bundle/large-javascript-chunk")).toHaveLength(0);
  });
});

describe("measureResourceSize", () => {
  it("returns Content-Length value for an uncompressed response (no encoding header)", async () => {
    const response = makeResponse({ "content-length": "123456" }, 0);
    expect(await measureResourceSize(fake<PlaywrightResponse>(response))).toBe(123_456);
  });

  it("falls back to body length when Content-Length is absent", async () => {
    const response = makeResponse({}, 200 * 1024);
    expect(await measureResourceSize(fake<PlaywrightResponse>(response))).toBe(200 * 1024);
  });

  it("ignores Content-Length when content-encoding is present (compressed response)", async () => {
    // Transfer size is 150 KB, decoded body is 600 KB -- the decoded size must win.
    const response = makeResponse(
      { "content-encoding": "gzip", "content-length": String(150 * 1024) },
      600 * 1024,
    );
    expect(await measureResourceSize(fake<PlaywrightResponse>(response))).toBe(600 * 1024);
  });

  it("caps the body at MAX_BODY_BUFFER_BYTES (10 MB) when Content-Length is absent", async () => {
    const oversized = 15 * 1024 * 1024;
    const response = makeResponse({}, oversized);
    expect(await measureResourceSize(fake<PlaywrightResponse>(response))).toBe(10 * 1024 * 1024);
  });
});

describe("bounded body reads", () => {
  const overCap = String(50 * 1024 * 1024);

  it("measureResourceSize never reads a compressed body whose length passes the cap", async () => {
    const response = unreadResponse({ "content-encoding": "gzip", "content-length": overCap });

    expect(await measureResourceSize(fake<PlaywrightResponse>(response))).toBe(10 * 1024 * 1024);
    expect(response.body).not.toHaveBeenCalled();
  });

  it("measureJsWithClassification never reads a body whose length passes the cap", async () => {
    const response = unreadResponse({ "content-length": overCap });

    const resource = await measureJsWithClassification(
      fake<PlaywrightResponse>(response),
      "https://example.com/app.js",
      false,
    );

    expect(resource.size).toBe(10 * 1024 * 1024);
    expect(response.body).not.toHaveBeenCalled();
  });
});

describe("measureJsWithClassification - source map URL", () => {
  it("keeps the map a sourcemap header names, without reading the body", async () => {
    const response = unreadResponse({ sourcemap: "framework.js.map", "content-length": "100" });

    const resource = await measureJsWithClassification(
      fake<PlaywrightResponse>(response),
      "https://example.com/_next/static/chunks/framework-abc.js",
      false,
    );

    expect(resource.sourceMapUrl).toBe("https://example.com/_next/static/chunks/framework.js.map");
    expect(response.body).not.toHaveBeenCalled();
  });

  it("reads the map a read body names in its last line", async () => {
    const response = {
      headers: (): Record<string, string> => ({}),
      body: (): Promise<Buffer> =>
        Promise.resolve(Buffer.from("run();\n//# sourceMappingURL=app.js.map\n")),
    };

    const resource = await measureJsWithClassification(
      fake<PlaywrightResponse>(response),
      "https://example.com/assets/app.js",
      false,
    );

    expect(resource.sourceMapUrl).toBe("https://example.com/assets/app.js.map");
  });
});

// A response that declares its length, for the paths that size a body without reading it.
function sizedResponse(body: string): ReturnType<typeof unreadResponse> {
  const response = unreadResponse({ "content-length": String(Buffer.byteLength(body)) });
  response.body.mockResolvedValue(Buffer.from(body));
  return response;
}

describe("measureJsWithClassification - large chunk code", () => {
  const FRAMEWORK_URL = "https://example.com/assets/vendor-abc.js";
  const largeBody = `${"x".repeat(210 * KB)}\n//# sourceMappingURL=vendor-abc.js.map\n`;

  it("reads a framework chunk over 200 KB that its Content-Length sized, for its code and map", async () => {
    const response = sizedResponse(largeBody);

    const resource = await measureJsWithClassification(
      fake<PlaywrightResponse>(response),
      FRAMEWORK_URL,
      true,
    );

    expect(resource.code).toBe(largeBody);
    expect(resource.sourceMapUrl).toBe("https://example.com/assets/vendor-abc.js.map");
    expect(resource.kind).toBe("framework");
  });

  it("leaves a framework chunk's body unread when source maps are off", async () => {
    const response = sizedResponse(largeBody);

    const resource = await measureJsWithClassification(
      fake<PlaywrightResponse>(response),
      FRAMEWORK_URL,
      false,
    );

    expect(resource.code).toBeUndefined();
    expect(response.body).not.toHaveBeenCalled();
  });

  it("finds an inline map whose comment is longer than the chunk's tail", async () => {
    const inlineMap = `data:application/json;base64,${"A".repeat(300 * KB)}`;
    const body = `${"x".repeat(210 * KB)}\n//# sourceMappingURL=${inlineMap}\n`;

    const resource = await measureJsWithClassification(
      fake<PlaywrightResponse>(sizedResponse(body)),
      "https://example.com/assets/app.js",
      true,
    );

    expect(resource.sourceMapUrl).toBe(inlineMap);
    expect(resource.code).toBe(body);
  });

  it("keeps no code for a chunk of 200 KB or less", async () => {
    const response = sizedResponse("x".repeat(200 * KB));

    const resource = await measureJsWithClassification(
      fake<PlaywrightResponse>(response),
      "https://example.com/assets/app.js",
      true,
    );

    expect(resource.code).toBeUndefined();
  });
});

describe("analyzeBundle - large chunk contributors", () => {
  const code = `${"a".repeat(150 * KB)}\n${"b".repeat(60 * KB)}`;
  const mapJson = JSON.stringify({
    version: 3,
    names: [],
    sources: ["src/one.ts", "src/two.ts"],
    mappings: "AAAA;ACAA",
  });
  const inlineMap = `data:application/json;base64,${Buffer.from(mapJson).toString("base64")}`;
  const page = fake<Page>({ evaluate: (): Promise<string[]> => Promise.resolve([]) });

  function mapContext(): MapFetchContext & { reports: string[] } {
    const reports: string[] = [];
    return {
      pageUrl: PAGE_URL,
      openPage: (): Promise<Page> => Promise.reject(new Error("no map page in unit tests")),
      report: (message): void => {
        reports.push(message);
      },
      cache: new Map(),
      reports,
    };
  }

  async function chunkFinding(
    resource: ResourceInfo,
    context: MapFetchContext,
  ): Promise<Finding | undefined> {
    const collected = { js: [resource], css: [], http: [] };
    const result = await analyzeBundle(page, PAGE_URL, collected, context);
    return result.findings.find((f) => f.rule_id === "bundle/large-javascript-chunk");
  }

  it("lists a large chunk's biggest original modules as its detail", async () => {
    const resource = {
      url: `${PAGE_URL}/assets/app.js`,
      size: 210 * KB,
      code,
      sourceMapUrl: inlineMap,
    };

    const finding = await chunkFinding(resource, mapContext());

    expect(finding?.detail).toBe(
      "Largest original modules: src/one.ts (150.0 KB), src/two.ts (60.0 KB).",
    );
  });

  it("gives no detail when the chunk's map can't be used", async () => {
    const context = mapContext();
    const resource = {
      url: `${PAGE_URL}/assets/app.js`,
      size: 210 * KB,
      code,
      sourceMapUrl: "https://cdn.example.net/app.js.map",
    };

    const finding = await chunkFinding(resource, context);

    expect(finding?.detail).toBeNull();
    expect(context.reports).toEqual(["source map /app.js.map not used: on another origin"]);
  });

  it("loads no map for a chunk whose code was not kept", async () => {
    const context = mapContext();
    const resource = {
      url: `${PAGE_URL}/assets/app.js`,
      size: 210 * KB,
      sourceMapUrl: "https://cdn.example.net/app.js.map",
    };

    const finding = await chunkFinding(resource, context);

    expect(finding?.detail).toBeNull();
    expect(context.reports).toEqual([]);
  });
});

describe("all four rules produce well-formed findings", () => {
  it("every finding has a 16-char hex id, bundle category, null source, and null wcag", () => {
    const findings = buildBundleFindings(
      [
        jsResource("https://example.com/a.js", MB),
        jsResource("https://example.com/b.js", 250 * KB),
      ],
      [cssResource(150 * KB)],
      ["http://cdn.example.com/x.js"],
      PAGE_URL,
    );
    expect(findings.length).toBeGreaterThan(0);
    for (const f of findings) {
      expect(f.id).toHaveLength(16);
      expect(f.id).toMatch(/^[0-9a-f]{16}$/);
      expect(f.category).toBe("bundle");
      expect(f.source).toBeNull();
      expect(f.wcag).toBeNull();
      expect(f.impact).toBeNull();
    }
  });

  it("total-js-size, total-css-size, and insecure-resource carry kind: null", () => {
    const findings = buildBundleFindings(
      [jsResource("https://example.com/a.js", MB)],
      [cssResource(150 * KB)],
      ["http://cdn.example.com/x.js"],
      PAGE_URL,
    );
    const nullKindRules = [
      "bundle/total-js-size",
      "bundle/total-css-size",
      "bundle/insecure-resource",
    ];
    for (const ruleId of nullKindRules) {
      const f = findings.find((x) => x.rule_id === ruleId);
      expect(f, `${ruleId} finding should exist`).toBeDefined();
      expect(f?.kind, `${ruleId} kind should be null`).toBeNull();
    }
  });

  it("large-javascript-chunk on an app URL carries kind: application", () => {
    const findings = buildBundleFindings(
      [jsResource("https://example.com/assets/app.js", 250 * KB)],
      [],
      [],
      PAGE_URL,
    );
    const f = findings.find((x) => x.rule_id === "bundle/large-javascript-chunk");
    expect(f?.kind).toBe("application");
  });
});

type ResponseHandler = (response: unknown) => void;

// A page whose response listener the test calls by hand.
function pageWithResponses(): { page: { on: Mock; off: Mock }; emit: ResponseHandler } {
  const handlers: ResponseHandler[] = [];
  const page = {
    on: vi.fn((_event: string, handler: ResponseHandler): void => {
      handlers.push(handler);
    }),
    off: vi.fn(),
  };
  const emit = (response: unknown): void => {
    for (const handler of handlers) handler(response);
  };
  return { page, emit };
}

describe("watchBundleResources", () => {
  it("waits for responses still being measured when it stops", async () => {
    const { page, emit } = pageWithResponses();
    const body = Promise.withResolvers<Buffer>();
    const stop = watchBundleResources(fake<Page>(page), stubLog(), "auto");
    emit({
      url: (): string => "https://example.com/app.js",
      status: (): number => 200,
      headers: (): Record<string, string> => ({ "content-type": "application/javascript" }),
      body: (): Promise<Buffer> => body.promise,
    });

    const stopped = stop();
    body.resolve(Buffer.from("console.log(1)"));
    const collected = await stopped;

    expect(collected.js).toHaveLength(1);
  });
});
