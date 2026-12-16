import type { CheckCategory, Effort, Severity } from "../types/index.js";

interface LighthouseCatalogEntry {
  rule_id: string;
  source: "lighthouse";
  vendor_rule_id: string | null;
  category: CheckCategory;
  default_severity: Severity;
  default_effort: Effort;
  wcag: string | null;
  title_template: string;
  description_template: string;
  recommendation: string;
}

const lighthouseCatalog: Record<string, LighthouseCatalogEntry> = {
  "perf/unused-css-rules": {
    rule_id: "perf/unused-css-rules",
    source: "lighthouse",
    vendor_rule_id: "unused-css-rules",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Reduce unused CSS",
    description_template: "CSS rules are loaded but not used by the page.",
    recommendation:
      "Remove unused CSS, use PurgeCSS or a similar tool, or split stylesheets to load only what is needed per page.",
  },
  "perf/unused-javascript": {
    rule_id: "perf/unused-javascript",
    source: "lighthouse",
    vendor_rule_id: "unused-javascript",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Reduce unused JavaScript",
    description_template: "JavaScript is loaded but not executed during page load.",
    recommendation:
      "Remove unused code, use tree shaking, or lazy-load modules that are not needed on initial load.",
  },
  "perf/unminified-css": {
    rule_id: "perf/unminified-css",
    source: "lighthouse",
    vendor_rule_id: "unminified-css",
    category: "perf",
    default_severity: "minor",
    default_effort: "low",
    wcag: null,
    title_template: "Minify CSS",
    description_template: "CSS files are not minified.",
    recommendation: "Minify CSS files using a build tool such as cssnano, Lightning CSS, or Vite.",
  },
  "perf/unminified-javascript": {
    rule_id: "perf/unminified-javascript",
    source: "lighthouse",
    vendor_rule_id: "unminified-javascript",
    category: "perf",
    default_severity: "minor",
    default_effort: "low",
    wcag: null,
    title_template: "Minify JavaScript",
    description_template: "JavaScript files are not minified.",
    recommendation: "Minify JavaScript using Terser, esbuild, or your bundler's production mode.",
  },
  "perf/total-byte-weight": {
    rule_id: "perf/total-byte-weight",
    source: "lighthouse",
    vendor_rule_id: "total-byte-weight",
    category: "perf",
    default_severity: "major",
    default_effort: "high",
    wcag: null,
    title_template: "Avoid enormous network payloads",
    description_template: "The total size of all network resources is too large.",
    recommendation:
      "Reduce total page weight by compressing assets, deferring non-critical resources, and removing unused dependencies.",
  },
  "perf/server-response-time": {
    rule_id: "perf/server-response-time",
    source: "lighthouse",
    vendor_rule_id: "server-response-time",
    category: "perf",
    default_severity: "major",
    default_effort: "high",
    wcag: null,
    title_template: "Reduce initial server response time (TTFB)",
    description_template: "The server took too long to respond to the initial document request.",
    recommendation:
      "Profile server-side rendering time, enable caching for repeated requests, and consider moving computation to a CDN edge function or static generation where possible.",
  },
  "perf/bootup-time": {
    rule_id: "perf/bootup-time",
    source: "lighthouse",
    vendor_rule_id: "bootup-time",
    category: "perf",
    default_severity: "major",
    default_effort: "high",
    wcag: null,
    title_template: "Reduce JavaScript execution time",
    description_template: "JavaScript takes too long to parse, compile, and execute on load.",
    recommendation:
      "Split large bundles, remove unused code, and defer or lazy-load scripts that are not needed for the initial render. Profile with the Performance panel to identify the heaviest call trees.",
  },
  "perf/largest-contentful-paint": {
    rule_id: "perf/largest-contentful-paint",
    source: "lighthouse",
    vendor_rule_id: "largest-contentful-paint",
    category: "perf",
    default_severity: "major",
    default_effort: "high",
    wcag: null,
    title_template: "Largest Contentful Paint is slow",
    description_template: "LCP measures how long the largest visible element takes to render.",
    recommendation:
      "Preload the LCP resource, eliminate render-blocking resources that delay its discovery, serve it from a CDN, and compress it. Target LCP under 2.5s.",
  },
  "perf/max-potential-fid": {
    rule_id: "perf/max-potential-fid",
    source: "lighthouse",
    vendor_rule_id: "max-potential-fid",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Max Potential First Input Delay is high",
    description_template:
      "The longest task on the main thread determines the worst-case input delay.",
    recommendation:
      "Break up long tasks into smaller chunks using scheduler.yield() or setTimeout, and move heavy computation off the main thread with a Web Worker.",
  },
  "perf/interactive": {
    rule_id: "perf/interactive",
    source: "lighthouse",
    vendor_rule_id: "interactive",
    category: "perf",
    default_severity: "critical",
    default_effort: "high",
    wcag: null,
    title_template: "Time to Interactive is high",
    description_template:
      "Time to Interactive measures how long until the page is fully interactive and responsive.",
    recommendation:
      "Reduce JavaScript execution time on load: split bundles, defer non-critical scripts, and minimize long tasks that block the main thread after initial render.",
  },
  "perf/bf-cache": {
    rule_id: "perf/bf-cache",
    source: "lighthouse",
    vendor_rule_id: "bf-cache",
    category: "perf",
    default_severity: "minor",
    default_effort: "medium",
    wcag: null,
    title_template: "Page prevented back/forward cache restoration",
    description_template:
      "The page is ineligible for bfcache, so navigating back requires a full reload.",
    recommendation:
      "Remove unload event listeners, avoid Cache-Control: no-store on the document, close open WebSocket or IndexedDB connections before unload, and check the Lighthouse bfcache section for the specific blocking reason.",
  },
  "perf/network-dependency-tree-insight": {
    rule_id: "perf/network-dependency-tree-insight",
    source: "lighthouse",
    vendor_rule_id: "network-dependency-tree-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Reduce the depth of critical request chains",
    description_template:
      "Long chains of dependent requests delay page rendering because each link must resolve before the next begins.",
    recommendation:
      "Preload critical resources with <link rel=preload>, flatten dependency chains where possible, and inline the smallest critical resources to eliminate a network round-trip.",
  },
  "perf/render-blocking-insight": {
    rule_id: "perf/render-blocking-insight",
    source: "lighthouse",
    vendor_rule_id: "render-blocking-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Eliminate render-blocking requests",
    description_template: "Requests block the first render of the page and may delay LCP.",
    recommendation:
      "Inline critical CSS, load non-critical CSS and scripts with async, defer, or media queries, and preload resources the first render needs.",
  },
  "perf/lcp-discovery-insight": {
    rule_id: "perf/lcp-discovery-insight",
    source: "lighthouse",
    vendor_rule_id: "lcp-discovery-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "low",
    wcag: null,
    title_template: "Make the LCP resource discoverable from the HTML",
    description_template:
      "The browser finds the Largest Contentful Paint resource late, or it is lazy-loaded.",
    recommendation:
      'Reference the LCP image directly in the HTML, remove loading="lazy" from it, and add fetchpriority="high" or a preload link.',
  },
  "perf/lcp-breakdown-insight": {
    rule_id: "perf/lcp-breakdown-insight",
    source: "lighthouse",
    vendor_rule_id: "lcp-breakdown-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Largest Contentful Paint time is spent outside resource loading",
    description_template:
      "Most of the LCP time goes to server response, resource discovery, or render delay instead of downloading the LCP resource.",
    recommendation:
      "Check which LCP subpart is longest: speed up the server response, make the resource discoverable earlier, or remove the scripts and styles that delay its render.",
  },
  "perf/image-delivery-insight": {
    rule_id: "perf/image-delivery-insight",
    source: "lighthouse",
    vendor_rule_id: "image-delivery-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Improve image delivery",
    description_template:
      "Images are larger than they need to be for their format, compression, or display size.",
    recommendation:
      "Compress images, serve WebP or AVIF, use srcset and sizes so each viewport gets an appropriately sized file, and convert animated GIFs to video.",
  },
  "perf/document-latency-insight": {
    rule_id: "perf/document-latency-insight",
    source: "lighthouse",
    vendor_rule_id: "document-latency-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "high",
    wcag: null,
    title_template: "Reduce document request latency",
    description_template:
      "The first request, for the HTML document, is slow because of redirects, server response time, or missing compression.",
    recommendation:
      "Remove redirects to the document, cache or statically generate the HTML, and compress text responses with gzip or Brotli.",
  },
  "perf/dom-size-insight": {
    rule_id: "perf/dom-size-insight",
    source: "lighthouse",
    vendor_rule_id: "dom-size-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "high",
    wcag: null,
    title_template: "Avoid excessive DOM size",
    description_template:
      "A large DOM increases memory usage and slows style calculations and layout.",
    recommendation:
      "Reduce the number of DOM nodes by virtualizing long lists, lazy-rendering off-screen content, and removing elements that are only conditionally needed.",
  },
  "perf/cache-insight": {
    rule_id: "perf/cache-insight",
    source: "lighthouse",
    vendor_rule_id: "cache-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "low",
    wcag: null,
    title_template: "Serve static assets with an efficient cache policy",
    description_template: "Static resources are served without long-lived cache headers.",
    recommendation:
      "Set Cache-Control: max-age=31536000, immutable on versioned static assets and use content-hashed filenames so caches can be invalidated by deploying new URLs.",
  },
  "perf/third-parties-insight": {
    rule_id: "perf/third-parties-insight",
    source: "lighthouse",
    vendor_rule_id: "third-parties-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Reduce the impact of third-party code",
    description_template: "Third-party scripts contribute significant main-thread time or payload.",
    recommendation:
      "Audit which third-party scripts are essential, load non-critical ones with async or defer, and consider self-hosting frequently used scripts to eliminate extra DNS lookups.",
  },
  "perf/font-display-insight": {
    rule_id: "perf/font-display-insight",
    source: "lighthouse",
    vendor_rule_id: "font-display-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "low",
    wcag: null,
    title_template: "Ensure text remains visible during web font load",
    description_template: "Web fonts are loaded without a font-display strategy.",
    recommendation:
      "Add font-display: swap (or optional for non-critical fonts) to all @font-face declarations so the browser renders fallback text immediately instead of hiding it while fonts download.",
  },
  "perf/duplicated-javascript-insight": {
    rule_id: "perf/duplicated-javascript-insight",
    source: "lighthouse",
    vendor_rule_id: "duplicated-javascript-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "medium",
    wcag: null,
    title_template: "Remove duplicated JavaScript modules",
    description_template: "The same JavaScript modules are shipped more than once across bundles.",
    recommendation:
      "Deduplicate dependency versions and configure the bundler to split shared modules into a common chunk.",
  },
  "perf/legacy-javascript-insight": {
    rule_id: "perf/legacy-javascript-insight",
    source: "lighthouse",
    vendor_rule_id: "legacy-javascript-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "low",
    wcag: null,
    title_template: "Avoid serving legacy JavaScript to modern browsers",
    description_template:
      "Bundles include polyfills and transforms that modern browsers do not need.",
    recommendation:
      "Raise the bundler's browser target, drop polyfills for Baseline features, and serve legacy bundles only to browsers that need them.",
  },
  "perf/modern-http-insight": {
    rule_id: "perf/modern-http-insight",
    source: "lighthouse",
    vendor_rule_id: "modern-http-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "medium",
    wcag: null,
    title_template: "Serve requests over HTTP/2 or HTTP/3",
    description_template: "Requests are served over HTTP/1.1, which lacks multiplexing.",
    recommendation: "Enable HTTP/2 or HTTP/3 on the server or CDN serving the page and its assets.",
  },
  "perf/cls-culprits-insight": {
    rule_id: "perf/cls-culprits-insight",
    source: "lighthouse",
    vendor_rule_id: "cls-culprits-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Fix the causes of layout shifts",
    description_template:
      "Elements move without user interaction, which raises Cumulative Layout Shift.",
    recommendation:
      "Reserve space for images, embeds, and ads with explicit dimensions or aspect-ratio, avoid inserting content above existing content, and use font-display with matched fallback metrics.",
  },
  "perf/forced-reflow-insight": {
    rule_id: "perf/forced-reflow-insight",
    source: "lighthouse",
    vendor_rule_id: "forced-reflow-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "medium",
    wcag: null,
    title_template: "Avoid forced reflows",
    description_template:
      "JavaScript reads layout properties after changing the DOM, forcing synchronous layout.",
    recommendation:
      "Batch DOM reads before writes, and move layout reads out of loops that also change styles.",
  },
  "perf/inp-breakdown-insight": {
    rule_id: "perf/inp-breakdown-insight",
    source: "lighthouse",
    vendor_rule_id: "inp-breakdown-insight",
    category: "perf",
    default_severity: "major",
    default_effort: "medium",
    wcag: null,
    title_template: "Interaction to Next Paint is slow",
    description_template: "An interaction took too long to produce the next frame.",
    recommendation:
      "Check which INP subpart is longest: break up long tasks before the interaction, shorten event handlers, and reduce rendering work after them.",
  },
  "perf/viewport-insight": {
    rule_id: "perf/viewport-insight",
    source: "lighthouse",
    vendor_rule_id: "viewport-insight",
    category: "perf",
    default_severity: "minor",
    default_effort: "low",
    wcag: null,
    title_template: "Optimize the viewport for mobile",
    description_template:
      "The page lacks a mobile viewport, so tap interactions may be delayed by up to 300 ms.",
    recommendation:
      'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the document head.',
  },
  "perf/mainthread-work-breakdown": {
    rule_id: "perf/mainthread-work-breakdown",
    source: "lighthouse",
    vendor_rule_id: "mainthread-work-breakdown",
    category: "perf",
    default_severity: "major",
    default_effort: "high",
    wcag: null,
    title_template: "Minimize main-thread work",
    description_template:
      "The main thread spends too long parsing, compiling, and executing scripts, and on style and layout.",
    recommendation:
      "Ship less JavaScript on load, split and defer bundles, and move heavy computation to a Web Worker.",
  },
  "perf/unsized-images": {
    rule_id: "perf/unsized-images",
    source: "lighthouse",
    vendor_rule_id: "unsized-images",
    category: "perf",
    default_severity: "minor",
    default_effort: "low",
    wcag: null,
    title_template: "Set explicit width and height on images",
    description_template: "Image elements lack explicit dimensions, which causes layout shifts.",
    recommendation:
      "Add width and height attributes, or a CSS aspect-ratio, to every image element.",
  },
};

export { lighthouseCatalog };
