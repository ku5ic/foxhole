# 2. Release 1.0.0: audit engines, finding normalization, error handling, wait strategy, MCP stdio, scoring, bundle classification

Date: 2026-06-01

## Status

Accepted

## Context

This record replaces ADR-001 to ADR-011 of the former `docs/decisions/`, and its sources are theirs.

### axe-core and Lighthouse as complementary audit engines (ADR-001)

Foxhole needs to audit frontend pages for accessibility violations and performance regressions. Several tools exist in this space. The key question is whether to use one engine that covers both concerns or two specialized engines.

### Finding normalization schema and stable ID format (ADR-002)

Foxhole wraps two audit engines that produce incompatible raw output formats. axe-core produces violation objects with impact strings and node selectors. Lighthouse produces audit objects with scores and opportunity details. Consumers of Foxhole output (both human report renderers and MCP tool callers) need a single, stable shape to work with.

The diff feature also requires that the same issue on the same page produces the same identifier across separate runs. Without stable IDs, regressions and improvements cannot be detected reliably.

### Error handling strategy (ADR-003)

Foxhole operates as both a CLI tool and an MCP server. Errors need to surface cleanly to humans via stderr and exit codes, and to MCP clients as structured error responses. The codebase needs a consistent approach that works for both consumers without duplicating error handling logic.

Two options were considered during Phase 0 planning:

- Option A: Result type everywhere in runners. Functions return `Promise<Result<T>>`. Call sites unwrap explicitly.
- Option B: Typed error classes, throw in runners, catch at orchestrator boundaries.

### Playwright wait strategy before running checks (ADR-004)

Foxhole audits single-page applications and server-rendered pages using a real Chromium browser. SPA frameworks render asynchronously after the initial HTML load. If an audit runner executes against the DOM before the application has finished rendering, it will produce incomplete or incorrect findings: missing elements, unresolved routes, partial content.

The question is how long to wait and what condition to wait for before handing the page to axe-core, Lighthouse, or the semantic checker.

### Lighthouse and the Playwright browser (ADR-005)

Foxhole uses Playwright to drive a Chromium browser for axe-core injection, semantic checks, and bundle analysis. It also uses Lighthouse for performance auditing. Both tools require a browser, but they manage their browser connections differently.

Playwright opens and controls a browser instance directly. Lighthouse opens its own Chrome instance via the `lighthouse` npm package's programmatic API. Connecting Lighthouse to an existing Playwright browser requires using Chrome DevTools Protocol (CDP) directly to pass the debugging port, which adds complexity and has historically been fragile across Lighthouse versions.

### MCP server uses stdio transport (ADR-006)

The MCP specification supports multiple transport mechanisms. The two practical options for a local developer tool are stdio (reading from stdin, writing to stdout) and HTTP with Server-Sent Events (SSE). The choice affects how Claude Code and other MCP clients connect to Foxhole.

### Monetization boundary is the --push flag (ADR-007)

Foxhole needs a sustainable monetization model that does not gate useful functionality behind a paywall. Developer tools that hobble their free tier are resisted by the community and rarely achieve the distribution needed for a business to form around them.

The hosted layer requires infrastructure (database, storage, job queue) that has real costs. The question is where to draw the line between the free CLI and the paid hosted product.

### No automatic crawling in v1, explicit URL list for SPA support (ADR-008)

Frontend audit tools often include a crawler that discovers pages automatically by following links from a seed URL. For SPA applications that render routes client-side, crawling is more complex: the crawler must execute JavaScript, wait for route transitions, and identify navigable routes from the client-side router rather than from `<a href>` links in the initial HTML.

Building a reliable SPA-aware crawler is a significant engineering effort. It also introduces new failure modes: infinite loops, duplicate page detection, handling authenticated routes, and managing crawl depth limits.

### Lighthouse finding mapping, scoreDisplayMode filtering, and the accessibility category boundary (ADR-009)

The first real Lighthouse run against a live URL exposed three defects in the mapping path that the unit tests did not catch, because the tests asserted on `Finding` shape rather than on semantic correctness against real Lighthouse output.

First, the runner treated every Lighthouse audit that was not a clear pass as a finding. The filter dropped audits with a numeric score at or above 0.9 and kept everything else, including audits with a null score. In Lighthouse a null score does not mean failure. It means the audit had nothing to evaluate. Audits carry a `scoreDisplayMode` that distinguishes real scored results (`binary`, `numeric`) from results that are not pass/fail signals (`notApplicable`, `informative`, `manual`, `metricSavings`). On a clean page, dozens of accessibility and best-practices audits return `notApplicable`. A single audit of a healthy page produced 68 findings, 63 of them critical, against a page that Chrome DevTools scored 99 performance, 100 accessibility, 100 best practices.

Second, the runner labelled every Lighthouse finding with `category: "perf"` regardless of which Lighthouse category the audit belonged to. Accessibility and best-practices audits surfaced under the performance category.

Third, the catalog had no entries for most of the audit IDs the runner was emitting, so the majority of findings fell through to the generic "review this audit in the Lighthouse documentation" recommendation. Most of those audit IDs should never have been findings in the first place.

### Scoring model: severity-weighted exponential decay (ADR-010)

Foxhole first used a linear penalty model: each finding subtracted a fixed number of points from a starting score of 100 (critical -15, major -8, minor -2), floored at 0. The page score was then the mean of category scores for categories with `status: "ok"`. Two defects emerged:

- Saturation. The linear penalty floored at 0. A page with seven or more criticals scored the same as a page with twenty.
- Empty-category inflation. A page with one critical accessibility finding and three clean categories scored around 96, because the three clean categories diluted the damage.

### Framework bundle classification (ADR-011)

The bundle runner measures JavaScript payload by intercepting every network response the browser makes during page load, summing decoded sizes, and comparing the total against a 500 KB threshold.

Modern framework-based SPAs (Next.js, Nuxt, SvelteKit, Astro) ship two categories of JavaScript. Framework chunks: React, the framework runtime, the router, server-component infrastructure. A minimal Next.js app delivers roughly 130 KB of framework JS, and a typical production app 200-400 KB before any product code. Application chunks: page components, utilities, and third-party libraries chosen by the product team. Both are executed on every page load.

Treating them identically produced two problems. A Next.js project with 420 KB of framework JS and 90 KB of app code fired the `bundle/total-js-size` major finding on every page. And the recommendation, "Split bundles, remove unused code, and lazy-load non-critical JavaScript", is useless for `react-dom.production.min.js`.

This differs from the `<script nomodule>` exclusion: polyfill chunks delivered via `nomodule` are never executed by modern browsers, so excluding them corrects the measurement. Framework chunks are fully executed. The issue is classification and communication, not measurement accuracy.

## Decision

### axe-core and Lighthouse as complementary audit engines (ADR-001)

We use axe-core for accessibility and Lighthouse for performance, and run both against every page when both checks are requested. ADR-009 below narrows this for the accessibility category, which axe-core alone populates.

### Finding normalization schema and stable ID format (ADR-002)

Superseded by `docs/spec/schemas.md` sections 1.3 and 2 and `docs/spec/architecture.md` section 5.3, which hold the current rules.

All runners normalize their raw output into the canonical `Finding` type before returning. No raw engine output leaves the runner layer. Finding IDs are stable hashes computed per `docs/spec/schemas.md` section 2. Severity, effort, and recommendation come from the findings catalog. When a vendor rule is not in the catalog, the runner falls back to a default severity (the tables in `docs/spec/findings-catalog.md`) and a generic recommendation, and emits a debug-level catalog-gap warning.

### Error handling strategy (ADR-003)

We use typed error classes (Option B). Runners throw typed errors. The runner orchestrator in `src/runner/index.ts` catches per-page failures, isolates them, and continues. The CLI top-level handler catches all unhandled errors and maps them to exit codes. The MCP tool handlers catch and return structured error responses.

The error classes (`FoxholeError`, `ConfigError`, `RunnerError`, `NetworkError`, `ReportError`) live in `src/errors.ts`.

As amended on 2026-05-31, after Phase 1, the codebase uses throw-everywhere. File I/O in `src/config/load.ts` and `src/audit/read-report.ts` throws `ConfigError` rather than returning `Result`. `Result<T>`, `ok()`, and `err()` stay in `src/errors.ts`, because the constraint `E extends FoxholeError` couples them with the error classes, and `src/types/index.ts` is generated from Zod schemas and can't host hand-written types. They have no callers.

- Rejected: Result everywhere in runners (Option A), because every boundary would need unwrap boilerplate while per-page isolation is handled once in the orchestrator.

### Playwright wait strategy before running checks (ADR-004)

We wait for Playwright's `networkidle` event, then add a fixed 500ms buffer before any runner executes against the page.

`networkidle` fires when there have been no more than two active network connections for at least 500ms. This covers most SPA hydration patterns, lazy-loaded components that fetch data on mount, and font loading. The buffer accounts for synchronous rendering work after the last network request, and matches the networkidle threshold, so the worst case is two networkidle cycles.

This logic lives once in `waitForPageReady` in `src/runner/browser.ts`, called by the runner orchestrator before dispatching to individual runners.

### Lighthouse and the Playwright browser (ADR-005)

Superseded by `docs/spec/architecture.md` section 13.4.

Foxhole owns the Playwright browser and passes its CDP endpoint to the `lighthouse` package programmatically, so one Chromium serves both. The two-process model first recorded here never shipped.

### MCP server uses stdio transport (ADR-006)

We use stdio transport. `foxhole mcp` starts a process that reads MCP messages from stdin and writes responses to stdout. Claude Code spawns the process directly:

```json
{
  "mcpServers": {
    "foxhole": {
      "command": "foxhole",
      "args": ["mcp"]
    }
  }
}
```

- Rejected: HTTP with SSE, because it fits hosted services with many clients; Foxhole is a local tool with one caller per process.

### Monetization boundary is the --push flag (ADR-007)

The CLI and MCP server are open source and free with no artificial limitations: all four checks, all output formats, unlimited local runs.

The monetization boundary is a single flag, `--push`. When a user runs `foxhole run --url https://example.com --push`, the local audit result is pushed to the Foxhole hosted service, which stores it and makes it available in the web dashboard, trend charts, and shareable report URLs. The first `--push` from a new machine prompts for an API key.

Nothing behind `--push` is implemented. The flag will be introduced when the hosted infrastructure is ready.

### No automatic crawling in v1, explicit URL list for SPA support (ADR-008)

v1 has no crawler. Users list the URLs or paths to audit via `--url` (single) or `--urls` (comma-separated). For `--build` mode, paths are relative to the local server root. Crawling is deferred to v2.

### Lighthouse finding mapping, scoreDisplayMode filtering, and the accessibility category boundary (ADR-009)

An audit becomes a candidate finding only when its `scoreDisplayMode` is `binary` or `numeric`. Audits with `notApplicable`, `informative`, `manual`, or `metricSavings` are never findings, regardless of score. For candidate findings, a score at or above 0.9 is a pass; below 0.9 produces a finding with severity from the catalog or the fallback. This refines ADR-002, whose severity table assumed all inputs were scored audits.

The runner walks `lhr.categories[*].auditRefs` to find each audit's Lighthouse category and maps it to a Foxhole `CheckCategory`. Lighthouse performance audits map to `perf`.

Lighthouse accessibility audits are not converted into findings; axe-core alone populates the accessibility category. Lighthouse's accessibility category runs axe-core internally, and running axe-core directly through Playwright gives richer node selectors, impact metadata, and an axe-core version under our control. Letting both populate `a11y` would need a dedup strategy across two rule ID schemes.

Lighthouse best-practices audits are dropped too. v1 has no matching Foxhole category, and inventing one is deferred until there is a concrete use case.

### Scoring model: severity-weighted exponential decay (ADR-010)

We replace the penalty-floor model with a severity-weighted exponential decay curve, and compute the page score from all findings on the page rather than the mean of category scores.

| Severity | Weight |
| -------- | ------ |
| critical | 10     |
| major    | 4      |
| minor    | 1      |

```
W     = sum of weights for all findings in the set
score = round(100 * exp(-W / SCORE_SCALE))
```

`SCORE_SCALE = 40`, a named constant in `src/audit/score.ts`.

| Findings             | W   | Score |
| -------------------- | --- | ----- |
| 0                    | 0   | 100   |
| 1 minor              | 1   | 98    |
| 1 major              | 4   | 90    |
| 1 critical           | 10  | 78    |
| 1 critical + 1 minor | 11  | 76    |
| 2 criticals          | 20  | 61    |
| 5 criticals          | 50  | 29    |
| 10 criticals         | 100 | 8     |
| 20 criticals         | 200 | 1     |

Category scores use the same `scoreFromFindings` function over only that category's findings. The report score is the mean of ok-page scores. Every additional finding lowers the score, and the curve approaches 0 without a floor clamp.

- Rejected: a pure log penalty, `round(100 - k * log(W + 1))`, because it is concave from the start, so later findings matter less, the wrong signal for an audit tool.
- Rejected: keeping the category mean and reweighting it, because the mean is the source of the inflation.

### Framework bundle classification (ADR-011)

Framework chunks count toward the JS size total. What changes is how the bundle runner classifies each chunk and what a finding's `kind`, `description`, and `recommendation` say.

Classification runs in two stages in `src/runner/bundle.ts`. First, `classifyResource` matches each JS chunk's URL path against `FRAMEWORK_URL_PATTERNS` (Next.js, Create React App, Vite, Nuxt 3, SvelteKit, Gatsby and webpack, Remix), at no body-read cost. `react-` is deliberately absent: a `/_next/static/chunks/react-*.js` chunk is more likely an application split named after a component, and a unit test locks this. Second, for chunks the URL leaves as `"application"`, `classifyByContent` scans the first 64 KB of the body for minification-surviving markers in `FRAMEWORK_CONTENT_SIGNATURES` (`"Minified React error #"`, `"__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED"`, `"__vue_app__"`, `"__sveltekit_"`). Angular has no content signature, because its Ivy function names appear in compiled app components too.

The result is stored in `ResourceInfo.kind`; `buildBundleFindings` stays pure and reads `resource.kind ?? classifyResource(resource.url)`.

`detectFramework` names the framework from `FRAMEWORK_ROOT_PATTERNS` (`/_next/`, `/_nuxt/`, `/_app/immutable/`, `/_astro/`, `/@vite/`, checked pattern-first). The `bundle/total-js-size` description then takes one of three forms: a framework and application byte breakdown when framework bytes were classified; an honest-gap note naming the detected framework when none were; or the plain total otherwise.

`bundle/large-javascript-chunk` sets `kind: "framework"` or `"application"`, and framework chunks get `FRAMEWORK_CHUNK_RECOMMENDATION`. The score impact is unchanged, and the `threshold` config field stays the lever for teams that accept framework cost.

- Rejected: excluding framework chunks from measurement, because the bytes are executed and the score should reflect it.
- Rejected: separate framework and application thresholds, because the extra config and finding logic buy nothing the description breakdown doesn't.
- Rejected: an `allowedFrameworkKb` allowance, because invisible budget adjustments make scores non-comparable across projects.
- Rejected: reading per-framework runtime manifests (`__BUILD_MANIFEST`, `__NUXT__`), because each reader is version-coupled and breaks across majors.
- Rejected: content scanning only, because it pays the body-read cost for chunks whose names already classify them.

## Consequences

### axe-core and Lighthouse as complementary audit engines (ADR-001)

- axe-core runs against the live DOM and maps findings to WCAG success criteria. Lighthouse produces Core Web Vitals and scored performance opportunities. Neither covers what the other does.
- Each page gets two audit passes.

### Finding normalization schema and stable ID format (ADR-002)

- Consumers of `Finding[]` don't need to know which engine produced a finding, and diff matches findings across runs by ID.
- Normalization keeps only the first selector of a multi-node axe-core violation. Per-node detail can be added later as an optional field.

### Error handling strategy (ADR-003)

- Runner call sites carry no unwrap boilerplate, and per-page isolation lives once in the orchestrator.
- A function's failure modes are less explicit than with `Result`; the typed error class and its `cause` name the failing layer.

### Playwright wait strategy before running checks (ADR-004)

- A slow page adds up to about one second of wait; ten SPA routes add about ten seconds.
- The fixed buffer is a heuristic and falls short for pages with heavy synchronous work after the last request. It can become configurable when a user reports missing findings.

### Lighthouse and the Playwright browser (ADR-005)

- One browser process per page serves Playwright and Lighthouse, so neither skews the other's measurements.

### MCP server uses stdio transport (ADR-006)

- No port management, authentication, network configuration, or firewall exceptions. The MCP client owns the process lifecycle.
- One process serves one client. Sharing a server across agents would need an HTTP transport.
- stdout is the transport channel, so all runner progress output goes to stderr, enforced in `src/runner/index.ts`.

### Monetization boundary is the --push flag (ADR-007)

- The free CLI has full value on its own, which maximizes distribution.
- Many users may never need the hosted layer, an accepted risk.
- No code is written toward `--push` or the hosted layer without an explicit decision to begin that work.

### No automatic crawling in v1, explicit URL list for SPA support (ADR-008)

- SPA users list their routes, which suits CI, where routes are known and stable.
- Audit scope is deterministic: no accidental routes, no depth limits, no crawl loops.
- A later crawler will be additive, and `--urls` stays the explicit override.

### Lighthouse finding mapping, scoreDisplayMode filtering, and the accessibility category boundary (ADR-009)

- Finding counts drop sharply and reflect real failures, and each category matches the engine that produced its findings.
- The catalog needs entries only for Lighthouse performance audits that can fail.
- Lighthouse's own accessibility and best-practices signals are gone; axe-core covers the first, and the second is a v1 scope decision.
- Schema-valid output was necessary but not sufficient. Validation should include a Lighthouse run against a known-good fixture page that produces few or no findings.

### Scoring model: severity-weighted exponential decay (ADR-010)

- Every score in every existing report changed, before any external consumer existed.
- The weights and `SCORE_SCALE` are named constants in `src/audit/score.ts`; retuning means changing them and recomputing fixtures.
- Tests assert strict monotonicity and the no-plateau property.

### Framework bundle classification (ADR-011)

- `Finding.kind` is `"framework" | "application" | null` in the schema. Every runner emits it, and older JSON reports fail `read-report` validation, accepted before release.
- The framework recommendation override is applied in the runner; the catalog structure is unchanged.
- Content classification reads the body of URL-unmatched JS chunks, bounded by the 10 MB cap and the 64 KB scan slice.
