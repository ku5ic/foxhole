import type { Page, Response as PlaywrightResponse } from "playwright";

import { bundleCatalog, MAX_TOTAL_JS_BYTES } from "../catalog/bundle.js";
import { catalogText } from "../catalog/index.js";
import type { BundleRuleId } from "../catalog/bundle.js";
import { largestContributors } from "./chunk-contributors.js";
import { buildTextFingerprint } from "./finding-id.js";
import type { RunnerLog } from "./log.js";
import { makeFinding } from "./make-finding.js";
import { findSourceMapUrl, loadSourceMap } from "./source-map.js";
import type { MapFetchContext } from "./source-map.js";
import { isLoopbackHostname } from "./network-guard.js";
import type { MakeFindingArgs } from "./make-finding.js";
import type { Finding, SourceMapsMode } from "../types/index.js";

interface BundleRunnerResult {
  findings: Finding[];
  bundle_size: number | null;
  framework_bundle_size: number | null;
}

interface ResourceInfo {
  url: string;
  size: number;
  kind?: "framework" | "application";
  // The source map a script names, by header or by the comment closing a body foxhole read.
  sourceMapUrl?: string;
  // The code of a mapped chunk over the single-chunk limit, kept for its module breakdown.
  code?: string;
  // That chunk's biggest original modules, read from its map, for the finding's detail.
  contributors?: string;
}

const JS_CONTENT_TYPES = ["application/javascript", "text/javascript"];
const CSS_CONTENT_TYPES = ["text/css"];
const MAX_SINGLE_JS_BYTES = 200 * 1024;
const MAX_TOTAL_CSS_BYTES = 100 * 1024;
// The largest size reported for one resource. A response that declares more is sized from its
// Content-Length without reading the body. Playwright buffers a body whole, so one with no
// Content-Length is still read in full.
const MAX_BODY_BUFFER_BYTES = 10 * 1024 * 1024;
// Body prefix scanned for content signatures. Framework runtime markers appear throughout
// minified bundles; 64 KB covers the preamble where bundler module definitions concentrate.
const CONTENT_SCAN_BYTES = 65_536;
// The byte "\n"; prettier and unicorn disagree on the casing of a hex literal.
const NEWLINE = 10;
// Bytes that may trail a script's last line.
const TRAILING_WHITESPACE = new Set(Buffer.from(" \t\r\n"));
// How many of a large chunk's original modules its finding lists.
const CONTRIBUTOR_LIMIT = 5;

function isContentType(response: PlaywrightResponse, types: string[]): boolean {
  const contentType = response.headers()["content-type"] ?? "";
  return types.some((t) => contentType.includes(t));
}

function hasPathExtension(rawUrl: string, ext: string): boolean {
  try {
    return new URL(rawUrl).pathname.endsWith(ext);
  } catch {
    return rawUrl.endsWith(ext);
  }
}

function declaredLength(response: PlaywrightResponse): number | null {
  const contentLength = response.headers()["content-length"];
  if (contentLength === undefined || contentLength === "") return null;
  const parsed = Number(contentLength);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

// The decoded body's length from Content-Length, or null when the header is missing or describes
// a compressed transfer. Under content-encoding, Content-Length is the compressed size while the
// body is decoded; using it would let gzipped bundles below the transfer threshold but above the
// decoded threshold slip past the size checks.
function uncompressedLength(response: PlaywrightResponse): number | null {
  const encoding = response.headers()["content-encoding"];
  return encoding === undefined || encoding === "" ? declaredLength(response) : null;
}

// A declared length past the cap means the decoded body is at least that large too.
function exceedsBodyCap(response: PlaywrightResponse): boolean {
  const declared = declaredLength(response);
  return declared !== null && declared > MAX_BODY_BUFFER_BYTES;
}

async function measureResourceSize(response: PlaywrightResponse): Promise<number> {
  if (exceedsBodyCap(response)) return MAX_BODY_BUFFER_BYTES;
  const declared = uncompressedLength(response);
  if (declared !== null) return declared;
  const body = await response.body();
  return Math.min(body.length, MAX_BODY_BUFFER_BYTES);
}

// A script's last non-empty line, where its sourceMappingURL comment sits. An inline data: map
// makes that line as long as the map, so no fixed-size tail holds it.
function lastLine(body: Buffer): string {
  let end = body.length;
  while (end > 0 && TRAILING_WHITESPACE.has(body[end - 1] ?? NEWLINE)) end -= 1;
  return body.subarray(body.lastIndexOf(NEWLINE, end - 1) + 1, end).toString("utf8");
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function sanitizeResourceUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const p = parsed.pathname;
    return p.length > 200 ? p.slice(0, 200) : p;
  } catch {
    const qi = rawUrl.indexOf("?");
    const path = qi === -1 ? rawUrl : rawUrl.slice(0, qi);
    return path.length > 200 ? path.slice(0, 200) : path;
  }
}

// Substrings matched against the URL path to identify framework-generated chunks.
// Framework bytes count toward the score (real execution cost), but the recommendation
// differs because the developer cannot split or remove these chunks directly.
const FRAMEWORK_URL_PATTERNS = [
  "/_next/static/chunks/framework", // Next.js React + framework runtime (dev: framework.js, prod: framework-[hash].js)
  "/_next/static/chunks/main-", // Next.js main entry (prod only; dev emits main.js which is a page bundle)
  "/_next/static/chunks/pages/_app", // Next.js app shell
  "/_next/static/chunks/webpack", // Next.js webpack runtime (dev: webpack.js, prod: webpack-[hash].js)
  "/static/js/runtime-main", // Create React App runtime
  "/node_modules/.vite/", // Vite pre-bundled deps
  "/assets/vendor-", // Vite convention: node_modules split chunk
  "/@vite/", // Vite dev HMR client (/@vite/client) and env module (/@vite/env)
  "/@react-refresh", // Vite React plugin Fast Refresh runtime (dev only)
  "/_nuxt/entry.", // Nuxt 3 runtime entry
  "/_nuxt/builds/meta.", // Nuxt 3 build metadata
  "/_app/immutable/entry/", // SvelteKit framework boot
  "/_app/immutable/start-", // SvelteKit Vite runtime shim
  "/@sveltejs/kit/", // SvelteKit dev server internal runtime modules (dev only)
  "/webpack-runtime-", // Gatsby / generic webpack runtime
  "/build/entry.client-", // Remix client entry
] as const;

const FRAMEWORK_CHUNK_RECOMMENDATION =
  "This is a framework chunk. Consider whether the chosen framework fits the project's size budget, or enable more aggressive tree-shaking via the bundler config.";

function classifyResource(url: string): "framework" | "application" {
  const path = sanitizeResourceUrl(url);
  return FRAMEWORK_URL_PATTERNS.some((pattern) => path.includes(pattern))
    ? "framework"
    : "application";
}

// Distinctive static-root path prefixes that identify a known framework app even when no individual
// chunk URL matches FRAMEWORK_URL_PATTERNS (e.g. Turbopack production builds whose chunk names are
// fully hashed with no framework-specific prefix). CRA (/static/), Vite (/assets/), Remix (/build/),
// and Gatsby roots are intentionally omitted: they are too generic to name a framework confidently.
const FRAMEWORK_ROOT_PATTERNS: readonly { pattern: string; name: string }[] = [
  { pattern: "/_next/", name: "Next.js" },
  { pattern: "/_nuxt/", name: "Nuxt" },
  { pattern: "/_app/immutable/", name: "SvelteKit" },
  { pattern: "/_astro/", name: "Astro" },
  // Vite is listed last: it names the bundler, not the UI framework. Framework-specific roots
  // above take precedence so that a SvelteKit or Nuxt app (which both use Vite) is named by
  // its framework, not its bundler.
  { pattern: "/@vite/", name: "Vite" },
];

function detectFramework(urls: string[]): string | null {
  // Patterns are checked in priority order across all URLs, so pattern specificity
  // (controlled by the order of FRAMEWORK_ROOT_PATTERNS) wins over URL load order.
  const paths = urls.map((url) => sanitizeResourceUrl(url));
  for (const { pattern, name } of FRAMEWORK_ROOT_PATTERNS) {
    if (paths.some((path) => path.includes(pattern))) return name;
  }
  return null;
}

// String literals that survive minification and are specific to a framework's runtime source.
// These appear in the framework's own bundle, not in app code that merely imports the framework,
// because minifiers preserve string literals and property keys even when mangling variable names.
// Angular is intentionally omitted: its Ivy function names (ɵɵdefineComponent) also appear in
// compiled app components, making them unreliable for chunk-level classification.
const FRAMEWORK_CONTENT_SIGNATURES = [
  "Minified React error #", // React error URL prefix, emitted many times in react-dom prod builds
  "__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED", // React internal sentinel (property key)
  "__vue_app__", // Vue 3 app instance property key, set only inside createApp mount logic
  "__sveltekit_", // SvelteKit runtime global prefix, not present in Svelte component code
] as const;

function classifyByContent(bodyText: string): "framework" | null {
  return FRAMEWORK_CONTENT_SIGNATURES.some((sig) => bodyText.includes(sig)) ? "framework" : null;
}

// Reads the response body once and uses it for size, content classification, the map comment
// and, for a large chunk, the code its map breaks down. A framework chunk matched by URL is sized
// from its header without reading the body (URL fast path), unless that breakdown needs it.
async function measureJsWithClassification(
  response: PlaywrightResponse,
  url: string,
  keepLargeChunkCode: boolean,
): Promise<ResourceInfo> {
  const { size, kind, body } = await measureJsBody(response, url, keepLargeChunkCode);
  const codeTail = body === null ? null : lastLine(body);
  const sourceMapUrl = findSourceMapUrl(url, response.headers(), codeTail);
  const keepCode =
    keepLargeChunkCode && body !== null && sourceMapUrl !== null && size > MAX_SINGLE_JS_BYTES;
  return {
    url,
    size,
    kind,
    ...(sourceMapUrl !== null && { sourceMapUrl }),
    ...(keepCode && { code: body.toString("utf8") }),
  };
}

async function measureJsBody(
  response: PlaywrightResponse,
  url: string,
  keepLargeChunkCode: boolean,
): Promise<{ size: number; kind: "framework" | "application"; body: Buffer | null }> {
  const urlKind = classifyResource(url);
  if (exceedsBodyCap(response)) return { size: MAX_BODY_BUFFER_BYTES, kind: urlKind, body: null };
  const declared = uncompressedLength(response);
  const codeNeeded = keepLargeChunkCode && (declared ?? 0) > MAX_SINGLE_JS_BYTES;
  if (urlKind === "framework" && declared !== null && !codeNeeded) {
    return { size: declared, kind: urlKind, body: null };
  }

  // An unmatched chunk needs its body for the content scan, which bypasses the Content-Length
  // shortcut but gives the same decoded-size accuracy; a framework chunk gets here for its
  // decoded size or its code.
  const body = await response.body();
  const scan = body.subarray(0, CONTENT_SCAN_BYTES).toString("utf8");
  return {
    size: Math.min(body.length, MAX_BODY_BUFFER_BYTES),
    kind: urlKind === "framework" ? urlKind : (classifyByContent(scan) ?? "application"),
    body,
  };
}

type BundleFindingFields = Omit<
  MakeFindingArgs,
  "category" | "ruleId" | "severity" | "effort" | "title" | "recommendation"
> & { recommendation?: string };

function makeBundleFinding(ruleId: BundleRuleId, fields: BundleFindingFields): Finding {
  return makeFinding({
    ...catalogText(bundleCatalog[ruleId]),
    category: "bundle",
    ruleId,
    ...fields,
  });
}

function sumFrameworkBytes(jsResources: ResourceInfo[]): number {
  return jsResources
    .filter((r) => (r.kind ?? classifyResource(r.url)) === "framework")
    .reduce((sum, r) => sum + r.size, 0);
}

function describeTotalJs(jsResources: ResourceInfo[], totalJs: number): string {
  const detail = formatKb(totalJs);
  const frameworkBytes = sumFrameworkBytes(jsResources);
  const detectedFramework = detectFramework(jsResources.map((r) => r.url));
  if (frameworkBytes > 0) {
    const frameworkLabel =
      detectedFramework === null ? "framework" : `${detectedFramework} framework`;
    return `Total JavaScript transferred is ${detail} (${formatKb(frameworkBytes)} ${frameworkLabel}, ${formatKb(totalJs - frameworkBytes)} application), which exceeds the 500 KB threshold.`;
  }
  return detectedFramework === null
    ? `Total JavaScript transferred is ${detail}, which exceeds the 500 KB threshold.`
    : `Total JavaScript transferred is ${detail}, which exceeds the 500 KB threshold. Detected a ${detectedFramework} app; a framework and application breakdown is not available for this build's chunk naming.`;
}

function totalJsFindings(jsResources: ResourceInfo[], pageUrl: string): Finding[] {
  const totalJs = jsResources.reduce((sum, r) => sum + r.size, 0);
  if (totalJs <= MAX_TOTAL_JS_BYTES) return [];
  const ruleId = "bundle/total-js-size";
  return [
    makeBundleFinding(ruleId, {
      pageUrl,
      description: describeTotalJs(jsResources, totalJs),
      // Empty detail: ruleId + pageUrl already uniquely identify this single-instance finding.
      // Passing the measured KB would make the ID change across runs.
      textFingerprint: buildTextFingerprint({ ruleId, detail: "" }),
    }),
  ];
}

function largeChunkFindings(jsResources: ResourceInfo[], pageUrl: string): Finding[] {
  const ruleId = "bundle/large-javascript-chunk";
  return jsResources
    .filter((resource) => resource.size > MAX_SINGLE_JS_BYTES)
    .map((resource) => {
      const sanitized = sanitizeResourceUrl(resource.url);
      const kind = resource.kind ?? classifyResource(resource.url);
      return makeBundleFinding(ruleId, {
        pageUrl,
        description: `${sanitized} is ${formatKb(resource.size)}.`,
        ...(kind === "framework" && { recommendation: FRAMEWORK_CHUNK_RECOMMENDATION }),
        semanticPath: sanitized,
        // The path, not the URL, so a --build run on another port keeps the ID.
        textFingerprint: buildTextFingerprint({ ruleId, detail: sanitized }),
        kind,
        detail: resource.contributors ?? null,
      });
    });
}

function totalCssFindings(cssResources: ResourceInfo[], pageUrl: string): Finding[] {
  const totalCss = cssResources.reduce((sum, r) => sum + r.size, 0);
  if (totalCss <= MAX_TOTAL_CSS_BYTES) return [];
  const ruleId = "bundle/total-css-size";
  return [
    makeBundleFinding(ruleId, {
      pageUrl,
      description: `Total CSS transferred is ${formatKb(totalCss)}, which exceeds the 100 KB threshold.`,
      // Empty detail: ruleId + pageUrl already uniquely identify this single-instance finding.
      textFingerprint: buildTextFingerprint({ ruleId, detail: "" }),
    }),
  ];
}

// Mixed content: an http subresource of an https page. Loopback is exempt, since a --build
// run or a local dev server is served over http on purpose.
function isInsecureSubresource(resourceUrl: string, pageUrl: string): boolean {
  if (!URL.canParse(resourceUrl) || !URL.canParse(pageUrl)) return false;
  const resource = new URL(resourceUrl);
  return (
    new URL(pageUrl).protocol === "https:" &&
    resource.protocol === "http:" &&
    !isLoopbackHostname(resource.hostname)
  );
}

function insecureResourceFindings(httpResources: string[], pageUrl: string): Finding[] {
  const ruleId = "bundle/insecure-resource";
  const insecure = httpResources.filter((resourceUrl) =>
    isInsecureSubresource(resourceUrl, pageUrl),
  );
  return insecure.map((resourceUrl) => {
    const sanitized = sanitizeResourceUrl(resourceUrl);
    return makeBundleFinding(ruleId, {
      pageUrl,
      description: `${sanitized} is loaded over HTTP instead of HTTPS.`,
      semanticPath: sanitized,
      textFingerprint: buildTextFingerprint({ ruleId, detail: resourceUrl }),
    });
  });
}

function buildBundleFindings(
  jsResources: ResourceInfo[],
  cssResources: ResourceInfo[],
  httpResources: string[],
  pageUrl: string,
): Finding[] {
  return [
    ...totalJsFindings(jsResources, pageUrl),
    ...largeChunkFindings(jsResources, pageUrl),
    ...totalCssFindings(cssResources, pageUrl),
    ...insecureResourceFindings(httpResources, pageUrl),
  ];
}

function deduplicateResources(resources: ResourceInfo[]): ResourceInfo[] {
  const seen = new Map<string, ResourceInfo>();
  for (const resource of resources) {
    const key = sanitizeResourceUrl(resource.url);
    const existing = seen.get(key);
    if (!existing || resource.size > existing.size) {
      seen.set(key, resource);
    }
  }
  return seen.values().toArray();
}

function filterNomoduleResources(
  resources: ResourceInfo[],
  nomoduleUrls: ReadonlySet<string>,
): ResourceInfo[] {
  return nomoduleUrls.size === 0 ? resources : resources.filter((r) => !nomoduleUrls.has(r.url));
}

async function collectNomoduleUrls(page: Page): Promise<Set<string>> {
  try {
    const urls: string[] = await page.evaluate(
      `Array.from(document.querySelectorAll('script[nomodule][src]')).map(el => el.src)`,
    );
    return new Set(urls);
  } catch {
    return new Set();
  }
}

interface CollectedResources {
  js: ResourceInfo[];
  css: ResourceInfo[];
  http: string[];
}

async function recordResponse(
  response: PlaywrightResponse,
  collected: CollectedResources,
  keepLargeChunkCode: boolean,
): Promise<void> {
  const responseUrl = response.url();
  const status = response.status();
  if (status < 200 || status >= 300) return;

  if (responseUrl.startsWith("http:")) collected.http.push(responseUrl);

  const isJs = isContentType(response, JS_CONTENT_TYPES) || hasPathExtension(responseUrl, ".js");
  const isCss = isContentType(response, CSS_CONTENT_TYPES) || hasPathExtension(responseUrl, ".css");

  if (isJs) {
    const resource = await measureJsWithClassification(response, responseUrl, keepLargeChunkCode);
    collected.js.push(resource);
    if (isCss) collected.css.push({ url: responseUrl, size: resource.size });
  } else if (isCss) {
    collected.css.push({ url: responseUrl, size: await measureResourceSize(response) });
  }
}

// Records the page's responses from before its one navigation, so bundle analysis needs no
// second load. The returned function stops recording and resolves once every response already
// seen has been measured. A body is read while its response is current, so a large chunk's code
// is kept here unless source maps are off.
function watchBundleResources(
  page: Page,
  log: RunnerLog,
  sourceMaps: SourceMapsMode,
): () => Promise<CollectedResources> {
  const collected: CollectedResources = { js: [], css: [], http: [] };
  const keepLargeChunkCode = sourceMaps !== "off";
  const measuring: Promise<void>[] = [];

  const measure = async (response: PlaywrightResponse): Promise<void> => {
    try {
      await recordResponse(response, collected, keepLargeChunkCode);
    } catch (err) {
      // body may not be available for redirects or certain resource types; non-fatal
      log.progress(
        `bundle: could not measure ${sanitizeResourceUrl(response.url())}: ${String(err)}`,
      );
    }
  };
  const responseHandler = (response: PlaywrightResponse): void => {
    measuring.push(measure(response));
  };

  page.on("response", responseHandler);
  return async () => {
    page.off("response", responseHandler);
    await Promise.allSettled(measuring);
    return collected;
  };
}

async function describeContributors(
  resource: ResourceInfo,
  sourceMaps: MapFetchContext,
): Promise<string | undefined> {
  if (resource.code === undefined || resource.sourceMapUrl === undefined) return undefined;
  const map = await loadSourceMap(resource.sourceMapUrl, sourceMaps);
  const contributors =
    map === null ? [] : largestContributors(map, resource.code, CONTRIBUTOR_LIMIT);
  if (contributors.length === 0) return undefined;
  const listed = contributors.map(({ module, bytes }) => `${module} (${formatKb(bytes)})`);
  return `Largest original modules: ${listed.join(", ")}.`;
}

// Only chunks whose code was kept are broken down, so this loads no map when source maps are off.
async function addContributors(
  resources: ResourceInfo[],
  sourceMaps: MapFetchContext,
): Promise<ResourceInfo[]> {
  return Promise.all(
    resources.map(async (resource) => {
      const contributors = await describeContributors(resource, sourceMaps);
      return contributors === undefined ? resource : { ...resource, contributors };
    }),
  );
}

async function analyzeBundle(
  page: Page,
  pageUrl: string,
  collected: CollectedResources,
  sourceMaps: MapFetchContext,
): Promise<BundleRunnerResult> {
  const nomoduleUrls = await collectNomoduleUrls(page);
  const uniqueJs = await addContributors(
    filterNomoduleResources(deduplicateResources(collected.js), nomoduleUrls),
    sourceMaps,
  );
  const uniqueCss = deduplicateResources(collected.css);
  const uniqueHttp = [...new Set(collected.http)];

  const findings = buildBundleFindings(uniqueJs, uniqueCss, uniqueHttp, pageUrl);
  const totalJs = uniqueJs.reduce((sum, r) => sum + r.size, 0);
  const frameworkJs = sumFrameworkBytes(uniqueJs);

  return {
    findings,
    bundle_size: totalJs > 0 ? totalJs : null,
    framework_bundle_size: frameworkJs > 0 ? frameworkJs : null,
  };
}

export { watchBundleResources, analyzeBundle };
export type { BundleRunnerResult, CollectedResources };
/**
@internal
*/
export {
  buildBundleFindings,
  classifyResource,
  classifyByContent,
  detectFramework,
  filterNomoduleResources,
  sanitizeResourceUrl,
  hasPathExtension,
  measureResourceSize,
  measureJsWithClassification,
};
/**
@internal
*/
export type { ResourceInfo };
