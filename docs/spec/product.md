# Foxhole v1 product spec

Version: 2.0.0
Status: Accepted
Owner: Sinisa
Last updated: 2026-12-20

This document is the single source of truth for what Foxhole v1 is and is not. Architecture, schemas, and per-phase implementation specs depend on this document. Changes here cascade.

## 1. Purpose

Foxhole is a frontend audit tool that runs accessibility, performance, semantic HTML, and bundle checks against URLs, local builds, or SPA route lists. It produces structured JSON that is consumed by both human-readable markdown reports and AI agents via an MCP server.

The free CLI is the product. Distribution and trust are the goal. Monetization is deferred to a hosted layer behind a single `--push` flag, which is out of scope for v1.

## 2. Goals

1. Produce audit output that reads like a senior engineer wrote it. Deterministic, scannable, actionable, no AI tells.
2. Point findings at exact source files and lines wherever source maps allow.
3. Run fast enough to belong in a developer's inner loop and in CI.
4. Expose the same audit capability through a CLI and an MCP server, sharing one orchestrator.
5. Ship as a single npm package installable globally or per project.
6. Stay open source and free with no artificial limitations.

## 3. Non-goals for v1

These are deliberately excluded. Each is deferred to a later version with a stated reason.

1. **Crawling.** Users provide targets explicitly via `--url`, `--urls`, `--build`, or a sitemap the site publishes (`--sitemap`); foxhole follows no links. Auto-discovery of routes is a v2 feature. Reason: scope, and SPA crawling is a hard problem that deserves its own design.
2. **Server-side audit compute.** All audits run on the user's machine. The hosted layer is Phase 2 and beyond. Reason: zero infrastructure cost until paying users justify it.
3. **LLM-generated narrative.** All report prose is rendered from deterministic templates and an authored findings catalog. LLM synthesis is a paid hosted feature, not part of the CLI. Reason: cost, latency, and reliability. The CLI must work offline and in CI.
4. **Plugin system.** Runners and report renderers are extensible internally via interfaces, but no public plugin API ships in v1. Reason: premature abstraction. Wait for real third-party demand.
5. **GUI or web dashboard.** CLI and MCP only. The hosted dashboard is a Pro tier feature, not v1.
6. **Auto-fix or codemods.** Foxhole reports findings, it does not modify user code. Reason: scope and trust. Auto-fix is a separate product surface.
7. **Visual regression.** No screenshot diffing. Reason: out of scope.
8. **i18n of report output.** English only in v1. Reason: scope.

## 4. Personas and primary workflows

### 4.1 Local developer running ad-hoc audits

A developer working on a feature wants quick feedback on their changes before opening a PR. They run:

```
foxhole run --url http://localhost:3000/checkout
```

They expect a human-readable markdown report in stdout, finished in under 15 seconds, pointing at the files they need to fix.

### 4.2 CI gate on pull requests

A team adds Foxhole to CI to prevent regressions. They run:

```
foxhole run --build ./dist --urls /,/products,/checkout --threshold 80 --output json --out ./audit.json
```

They expect a non-zero exit code on threshold failure, a JSON report uploaded as a CI artifact, and a run completing in under 90 seconds for a 3-route audit.

### 4.3 AI agent calling MCP tools

A developer using Claude Code asks the agent to audit their app. The agent invokes:

```
mcp tool: run_accessibility_audit
input: { url: "http://localhost:3000" }
```

`url` may be omitted when a `foxhole.config.json` in the server's working directory supplies one.

It expects a structured JSON response in under 5 seconds, with findings the agent can reason about and present to the user.

## 5. CLI surface

### 5.1 Commands

The CLI exposes five commands.

```
foxhole run        Run an audit
foxhole compare    Diff two audit reports
foxhole report     Re-render a JSON report as markdown
foxhole init       Generate a foxhole.config.json scaffold in the current directory
foxhole mcp        Start the MCP server over stdio
```

### 5.2 `foxhole run`

Runs an audit and produces a report. Targets come from exactly one of `--url`, `--urls`, `--build`, or `--sitemap`, or from the config's `url` or `urls` when no target flag is given. If `--build` is combined with `--urls`, the URL list is treated as paths relative to the served build.

Flags:

| Flag                  | Type               | Default                            | Description                                                                                                                                                                    |
| --------------------- | ------------------ | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--url`               | string             | none                               | Single target URL                                                                                                                                                              |
| `--urls`              | string             | none                               | Comma-separated list of URLs or paths                                                                                                                                          |
| `--build`             | string             | none                               | Path to a static build directory, served on an internal port                                                                                                                   |
| `--sitemap`           | string             | none                               | Sitemap or sitemap index URL; its same-origin page URLs are audited (section 7.4)                                                                                              |
| `--max-urls`          | number             | `50`                               | Most pages a `--sitemap` run audits                                                                                                                                            |
| `--checks`            | string             | all but `agentic`                  | Comma-separated subset of `perf,a11y,semantic,bundle,agentic`                                                                                                                  |
| `--output`            | enum               | `markdown`                         | `markdown`, `json`, `sarif` (2.1.0) or `junit`                                                                                                                                 |
| `--out`               | string             | stdout                             | File path for the report                                                                                                                                                       |
| `--config`            | string             | `./foxhole.config.json` if present | Path to a config file                                                                                                                                                          |
| `--threshold`         | number             | none                               | Fail with exit code 1 if overall score drops below N                                                                                                                           |
| `--throttling`        | enum               | `none`                             | Lighthouse throttling preset: `desktop`, `mobile`, or `none`                                                                                                                   |
| `--concurrency`       | number             | `1`                                | Number of pages to audit in parallel. Above 1, perf scores become less reliable                                                                                                |
| `--perf-runs`         | number             | `1`                                | Lighthouse runs per page, 1 to 10. The run closest to the median FCP and TTI is reported, as Lighthouse's `computeMedianRun` picks it                                          |
| `--exclude-framework` | boolean            | `false`                            | Exclude framework-classified JS findings from score computation                                                                                                                |
| `--no-sandbox`        | boolean            | `false`                            | Run Chromium without its sandbox; `FOXHOLE_NO_SANDBOX=1` does the same                                                                                                         |
| `--baseline`          | string             | none                               | An earlier JSON report. Findings it has on the same page path and with the same ID are marked `accepted` and left out of every score, so `--threshold` gates only new ones     |
| `--header`            | string, repeatable | none                               | `name:value` HTTP header sent to the audited page's origin, and by Lighthouse to every host the page loads from. A `Cookie` header is refused; cookies go in `--storage-state` |
| `--storage-state`     | string             | none                               | Playwright storage state file. Its cookies reach every check, Lighthouse included; its `localStorage` reaches every check but Lighthouse                                       |
| `--wait-for`          | string             | none                               | CSS selector every page must show, after networkidle and the 500 ms buffer, before checks run. A page where it never shows is errored                                          |
| `--wait-timeout`      | number             | `30000`                            | Milliseconds allowed for navigation, `--wait-for`, and each config action                                                                                                      |
| `--source-maps`       | enum               | `auto`                             | Source locations and source map reads: `auto`, `on` (warn on each one that can't be used) or `off` (section 10)                                                                |
| `--quiet`             | boolean            | `false`                            | Suppress progress output to stderr                                                                                                                                             |

Mutual exclusion rules:

- `--url` and `--urls` are mutually exclusive, and `--build` takes no `--url`
- `--build` needs `urls`, from `--urls` or the config
- `--sitemap` takes none of `--url`, `--urls` or `--build`
- `--threshold` only affects exit code, not report content

### 5.3 `foxhole compare`

```
foxhole compare <before.json> <after.json>
```

Output is always JSON written to stdout. Use shell redirection to write to a file.

Flags:

| Flag            | Type   | Default | Description                                                                                                                                              |
| --------------- | ------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--threshold`   | number | none    | Exit with code 1 if `score_delta` is below this N                                                                                                        |
| `--fail-on-new` | enum   | none    | `critical`, `major` or `minor`. Exit with code 1 if `regressions` holds a finding this severe or worse that the after run did not accept from a baseline |

`score_delta` is `after.score - before.score`. A threshold of `0` fails on any score regression; a positive threshold requires a minimum improvement.

Produces a `RunDiff` (see schemas spec) showing regressions, improvements, and unchanged findings.

### 5.4 `foxhole report`

```
foxhole report <report.json>
```

Re-renders an existing JSON report. Useful for CI workflows that store JSON and render later, or for re-rendering with future template changes. Output goes to stdout; use shell redirection to write to a file.

Flags:

| Flag       | Type | Default    | Description                                          |
| ---------- | ---- | ---------- | ---------------------------------------------------- |
| `--output` | enum | `markdown` | Output format: `markdown`, `json`, `sarif`, `junit`. |

### 5.5 `foxhole init`

Generates a `foxhole.config.json` in the current directory. If a `foxhole.config.json` already exists, the command prompts interactively (y/N) before overwriting.

### 5.6 Examples

```
foxhole run --url https://example.com
foxhole run --urls https://example.com/login,https://example.com/dashboard
foxhole run --build ./dist --urls /login,/dashboard
foxhole run --url https://example.com --checks a11y,semantic
foxhole run --url https://example.com --output json --out ./audit.json
foxhole run --config foxhole.config.json --threshold 80
foxhole run --build ./dist --urls /,/products --concurrency 2
foxhole compare ./before.json ./after.json
foxhole report ./audit.json
foxhole report ./audit.json --output json
foxhole init
```

## 6. Configuration file

### 6.1 Shape

```json
{
  "urls": ["https://example.com/login", "https://example.com/dashboard"],
  "checks": ["perf", "a11y", "semantic"],
  "output": "json",
  "out": "./audits/latest.json",
  "threshold": 80,
  "throttling": "none",
  "concurrency": 1,
  "perf_runs": 1,
  "exclude_framework": false,
  "headers": { "x-preview-token": "..." },
  "header_origins": ["https://example.com"],
  "storage_state": "./auth/state.json",
  "wait_for": "main",
  "wait_timeout": 30000,
  "actions": {
    "https://example.com/dashboard": [
      { "action": "fill", "selector": "#search", "value": "invoices" },
      { "action": "click", "selector": "#apply" },
      { "action": "wait", "selector": ".results" }
    ]
  }
}
```

All fields are optional. A `--header` flag replaces the config's `headers`. MCP audits send the config's `headers` only when every target's origin is in `header_origins`, and none otherwise. Lighthouse, with `perf` or `agentic`, sends them to every host the page loads from, so `header_origins` limits which targets get headers, not which hosts Lighthouse reaches. `actions` keys must match a `url` or `urls` entry as written; each page runs its steps in order after loading (and after `wait_for`), then waits for networkidle and the 500 ms buffer again before its checks. Lighthouse loads each page itself, and its snapshot mode scores no performance metric, so `perf` and `agentic` are skipped, with that reason, on a page that has actions. Header values never appear in logs, errors or reports. Set `url` or `urls`, not both; a CLI flag or MCP input naming either replaces both, and the config's `actions` then apply only to a target written the same as one of their keys. Validation is performed by Zod. Unknown fields cause a hard error to prevent silent typos. `--quiet` is a CLI-only flag and is not accepted in the config file.

### 6.2 Resolution order

Each setting comes from the first of:

1. A CLI flag
2. One config file: the file named by `--config`, or `foxhole.config.json` in the current working directory when `--config` is absent. The two are never merged.
3. The built-in default

### 6.3 Path resolution

A relative `storage_state` in the config file resolves against the config file's folder. `out` resolves against the current working directory, like the `--out` flag.

## 7. Input modes

### 7.1 `--url` (single page)

Audits one URL. Simplest mode.

### 7.2 `--urls` (route list)

Comma-separated URLs. Without `--build`, every entry must be an absolute http or https URL; a path is rejected as an invalid URL. Paths are accepted only with `--build`.

### 7.3 `--build` (local static build)

Foxhole spins up an internal HTTP server bound to an OS-assigned ephemeral port, serving the build directory via `serve-handler`. Used together with `--urls` to specify routes. The server is torn down when the audit completes.

Limitations:

- The internal server is static-file only. SPAs requiring server-side rendering or API calls will not work in `--build` mode without a separate backend running.
- No SPA fallback is applied. Routes must map to files that exist in the build directory; paths that do not resolve to a file receive a 404. Applications requiring SPA routing need to be audited against a running development server instead.

### 7.4 `--sitemap` (sitemap list)

Fetches a sitemap and audits the page URLs its `<loc>` entries list: same origin as the sitemap only, normalized and deduped, at most `--max-urls` (default 50). A sitemap index is followed one level: each same-origin child sitemap is fetched once, in order, until enough pages are known; nested indexes are not followed. Entries dropped for another origin, and a list cut at `--max-urls`, are reported on stderr. `--sitemap` takes no `--url`, `--urls`, or `--build`, and records `input_mode: "sitemap"`.

This is an explicit list the site publishes, not crawling: foxhole never follows links. Sitemaps are read with a scanner for `<loc>` text, CDATA and the five XML entities, which the sitemaps protocol requires, so no XML parser is involved; a sitemap over 50 MB, the protocol's limit, is refused.

## 8. Checks

Five check categories. Each is independently enableable via `--checks`, and all but `agentic` run by default.

### 8.1 `perf`

Wraps Lighthouse. Reports lab metrics (LCP, CLS, FCP, TTFB, TBT, and Max Potential FID), Lighthouse performance score, and key opportunities (oversized images, render-blocking resources, unused CSS, etc.).

### 8.2 `a11y`

Wraps axe-core. Reports accessibility violations with WCAG mappings, severity, and affected elements.

### 8.3 `semantic`

Custom DOM walker. Reports issues that axe does not catch:

- A page with no h1
- Multiple h1 elements
- Heading order violations (skipped levels)
- Interactive elements with no accessible text
- Inputs without an associated label
- Images with no alt attribute
- Non-button elements made clickable as buttons with no keyboard access

### 8.4 `bundle`

Analyzes network requests captured during page load. Reports:

- Oversized JavaScript: total JS size above 500KB, or any single JS file above 200KB (thresholds are hardcoded in this release)
- Oversized CSS: total CSS size above 100KB (threshold is hardcoded in this release)
- Resources loaded over HTTP on an HTTPS page

Bundle analysis uses decoded body size, capped at 10 MB per resource, not compressed transfer size, so a gzipped bundle cannot slip under a threshold its decoded size breaks.

### 8.5 `agentic`

Wraps Lighthouse's agentic browsing audits, which ask whether AI agents can use the site. Opt-in. Reports:

- An `llms.txt` that is not a usable Markdown summary; a 404 is not a finding
- An Agentic Resource Discovery manifest that does not load or match its schema. An app that answers the probed `/.well-known/` paths with its HTML page has no manifest, so it gets no finding
- WebMCP forms with an invalid schema; foxhole turns WebMCP on in Chromium only for this check
- Accessibility tree problems, only when `a11y` is not requested, since axe reports the same rules; they are reported after all when `a11y` errors

Layout shift, which Lighthouse also lists here, stays in `perf`. The check sets no performance metrics. It errors when Lighthouse could not run one of the audits it reports.

It requests `/robots.txt`, `/llms.txt`, `/.well-known/ard.json`, `/.well-known/ai-catalog.json` and any manifest the site links. The CLI follows a manifest link wherever it points; MCP audits apply the private-network guard to it.

## 9. Output

### 9.1 Formats

Four formats. JSON is the canonical machine-readable form. Markdown, SARIF 2.1.0 and JUnit XML are rendered from it.

The MCP server always returns JSON. The CLI defaults to markdown for human consumption.

### 9.2 JSON

Conforms to the `AuditReport` interface defined in the schemas spec. Versioned via the top-level `version: 1` field. Breaking changes increment this number.

### 9.3 Markdown

Rendered from the JSON in code (`src/report/markdown.ts`). Key properties:

- The summary is built from page count, score, severity counts, critical issues and runner errors
- Prioritized fixes are ranked and deduplicated across pages, each with its recommendation
- With more than one page, a per-page category table follows; findings are grouped by category
- Findings a `--baseline` report accepted are counted in the summary and in each fix, and tagged `(accepted)`
- A run-details section always closes the report

No prose generation, no LLM, no variability between runs on the same input.

### 9.4 Voice and style rules

These apply to all rendered output, all error messages, and all log lines:

- Plain ASCII punctuation only. No em dashes, no smart quotes.
- No AI tells. No "Certainly", "Great question", "I hope this helps", "Let's dive in", "In conclusion", "It's worth noting that".
- Senior engineer tone. Direct, factual, prioritized.
- No marketing language, no exaggerated claims, no emojis in output.

These rules are enforced by:

1. The findings catalog. Every recommendation string is hand-authored and reviewed.
2. The renderer. It builds text from report fields only; it generates no prose.

No automated scan checks report text for forbidden tokens; catalog strings are reviewed by hand.

## 10. Source locations and source maps

### 10.1 Behavior

With `--source-maps` at `auto` (the default) or `on`, foxhole adds two things to findings when the page allows it:

- `source` on axe and semantic findings: where the offending element is in the project's source, with a snippet. The runner reads it from the metadata a framework's dev build attaches to the element, walking up to the nearest element that has some:

  | Framework | Metadata                                       | Gives                                                          |
  | --------- | ---------------------------------------------- | -------------------------------------------------------------- |
  | Svelte 5  | `__svelte_meta.loc`, set only by `dev` builds  | file, line, column (0-based, shifted to 1-based)               |
  | React 18  | the element's fiber `_debugSource`, from Babel | file, line, column                                             |
  | Vue 3     | the component's `type.__file`                  | file only; the line is the one line setting the element's `id` |

  React 19 removed `_debugSource` and Angular exposes no location, so their findings keep `source: null`.

- `detail` on `bundle/large-javascript-chunk`: the five original modules that produced the most bytes of the chunk, read from its source map. A segment counts up to the next segment on its line, the last one to the line's end, in UTF-8 bytes. A module in a package is named from its `node_modules/` folder, and one with a `file:` source by its file name and two nearest folders, so no build machine path reaches the report.

A location or map foxhole can't use leaves `source` null or the detail empty, and the finding still ships.

### 10.2 Modes

- `auto` (default): read and verify, and log each failure at debug level (`FOXHOLE_DEBUG=1`)
- `on`: the same, with a warning on stderr for each failure
- `off`: read no element metadata, keep no chunk code and fetch no map

### 10.3 Limitations

- Element locations need a dev build's metadata on the page. Production builds strip it, so a public production URL gets no `source`.
- Only a page on loopback, a `--build` run or a local dev server, can point at files. Foxhole reads them from the working directory.
- A map is used only when the script names it, by a `sourcemap` (or `x-sourcemap`) header or a closing `sourceMappingURL` comment, or inline as a `data:` URL. It is fetched through the browser, with the page's headers and the MCP network guard, only from the audited origin, before and after redirects. Foxhole asks for it uncompressed. It needs a `Content-Length` of at most 5 MB, a server that compresses it anyway gets it skipped, and each fetch has 15 seconds.
- A location reflects the build that served the page, not the file on disk since.

### 10.4 Verification

Foxhole never reports a location it cannot verify. A candidate becomes `source` only when:

- its file has a source extension: `.svelte`, `.vue`, `.jsx`, `.tsx`, `.ts`, `.js` or `.mjs`
- no part of its path, or of the path a link resolves to, is a dot folder or file (`.env`, `.git`) or `node_modules`
- it sits inside the working directory after symlinks resolve
- it is at most 1 MB, and its line exists
- for Vue, exactly one line sets the element's `id`

The snippet is the line with one line of context on each side, each capped at 200 characters. Anything else gives `source: null`.

## 11. Exit codes

| Code | Meaning                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Audit completed, score met threshold (or no threshold set)                                                                                              |
| 1    | Audit completed, score below threshold                                                                                                                  |
| 2    | Runtime error (browser launch failure, invalid config, network error preventing audit, etc.), or any page or check errored; the report is still written |

Exit code 1 is reserved for "the audit ran, the result is bad". Exit code 2 means "the audit could not run, in full or in part", usage errors such as an unknown flag or command included. This distinction matters in CI.

## 12. MCP server

### 12.1 Transport

stdio. The MCP server is launched via `foxhole mcp` and communicates over stdin/stdout using the MCP protocol.

### 12.2 Tools

Six tools, all sharing the orchestrator with the CLI. Each declares an output schema and returns `structuredContent` alongside the text content; failures return `isError: true`. Each carries `readOnlyHint: true`, and the three audit tools `openWorldHint: true`. Audit tool inputs take `urls` as an array (`run_full_audit` also takes `checks`, limited to the section 8 categories), and send `notifications/progress` per finished page when the request carries a progress token:

| Tool                      | Purpose                                                                                                  |
| ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `run_full_audit`          | Run the requested checks (all but `agentic` by default) against a URL or URLs, return full `AuditReport` |
| `run_accessibility_audit` | Run only the a11y check, return each page's status, error and a11y findings                              |
| `run_performance_audit`   | Run only the perf check, return each page's status, error, findings and metrics                          |
| `get_prioritized_fixes`   | Return a report's ranked fixes, filtered by `severity`, `category`, `page` and `limit`                   |
| `compare_runs`            | Compare two reports, return a `RunDiff`                                                                  |
| `generate_report`         | Render a report as Markdown or JSON                                                                      |

Audit tools return a `report_id`; the server keeps the last 20 reports in memory. Finding text comes from the audited page, so the audit tools, `generate_report` and `compare_runs` return at most 50 findings per page or `RunDiff` list, with long text cut at 300 characters, and the summary says how many it left out; the CLI report keeps everything. The three report tools name a report by `report_id` or by `report_path`, a JSON report inside the server's working directory (`compare_runs` takes `before_` and `after_` variants of both). Audit tools take a `build` input, a static build directory inside the working directory, served on loopback with `urls` as paths in it.

**Config pickup for audit tools.** `run_full_audit`, `run_accessibility_audit`, and `run_performance_audit` all load `foxhole.config.json` from the server's working directory on each invocation. All three accept an optional `config` string input, which may name only that same root file: a config deeper in the tree, such as one in `node_modules`, could set `allow_private_network`, and the agent choosing the path may be steered by page content.

Input precedence (highest to lowest): explicit tool input > `foxhole.config.json` > built-in defaults.

`url` and `urls` are optional at the schema level in all three tools. At least one URL must be resolvable from either the tool input or the config file. A config file that is found but provides no `url` or `urls` is a `ConfigError`. When no config is present and no URL is passed, the error message directs the caller to pass a URL or add one to the config.

`run_full_audit` takes `checks` and `threshold`, and it and `run_performance_audit` take `perf_runs`; when an input is absent, the config or the default applies. `throttling`, `concurrency`, `exclude_framework`, `allow_private_network`, `headers`, `wait_for`, `wait_timeout` and `actions` come only from the config or the defaults; an agent cannot pass them. MCP audits refuse private and link-local addresses unless `allow_private_network` is `true`; Chromium is launched through a local proxy that resolves and checks every destination, redirects and Lighthouse requests included.

### 12.3 Statelessness

The MCP server keeps nothing on disk and nothing between server runs. Within a run it holds the last 20 audit reports in memory, named by `report_id`; follow-up tools take that id or a `report_path` to a JSON report inside the working directory. The cache is lost when the server stops.

This keeps the server simple and aligns with the "no server-side state without paying users" principle.

## 13. Performance budgets

These are commitments, not aspirations. Phase reviews check actual performance against these numbers.

| Scenario                                          | Target           |
| ------------------------------------------------- | ---------------- |
| Single URL, all checks, default profile           | Under 15 seconds |
| Single URL, a11y + semantic only                  | Under 5 seconds  |
| Single URL, perf only                             | Under 12 seconds |
| 10-route SPA via `--urls`, all checks, sequential | Under 90 seconds |
| MCP `run_accessibility_audit` call                | Under 5 seconds  |
| MCP `run_full_audit` for single URL               | Under 15 seconds |

Hardware reference: M-series Mac, 16GB RAM, gigabit connection to localhost or fast internet to public URLs. Slower hardware proportionally affects all numbers.

If a phase implementation blows a budget, that is a trigger to revisit, not a thing to ignore.

## 14. Performance and accuracy tradeoffs

The defaults optimize for the common case: a developer running locally or in CI on a single URL or small route list, wanting fast feedback, accepting that absolute perf scores are noisy.

Tunable knobs and their tradeoffs:

| Knob            | Default | Faster                    | More accurate              |
| --------------- | ------- | ------------------------- | -------------------------- |
| `--concurrency` | 1       | Higher (page parallelism) | 1 (no resource contention) |
| `--throttling`  | none    | none (observed)           | mobile (full throttling)   |
| `--perf-runs`   | 1       | 1                         | 3 or more (median run)     |
| `--checks`      | all     | subset                    | all                        |
| `--source-maps` | auto    | off (no map fetches)      | auto or on                 |

Document these in the README and the spec. Do not hide them. Power users tune from defaults.

Known accuracy considerations:

- Lighthouse perf scores have inherent run-to-run variance of 3-5 points. Threshold-based CI failures should use a tolerance band, not exact matching.
- axe-core ruleset versions affect findings. The active version is recorded in `RunMeta.dependencies.axe_core`.
- `networkidle + 500ms` never completes on sites with persistent connections. The idle wait gives up after `--wait-timeout` (default 30 s), warns, and audits the loaded page; `--wait-for` then makes sure late content is present before the checks run.
- Findings are identified by stable hashes (page path + rule id + the element's tag with its id, label or role + text fingerprint), not CSS path. This makes `compare_runs` resilient to layout changes.

## 15. Acceptance criteria for v1.0.0

These are the conditions under which v1.0.0 ships.

### Functionality

- All five commands implemented and documented
- All input modes (`--url`, `--urls`, `--build`, `--build --urls`) functional
- All five checks (`perf`, `a11y`, `semantic`, `bundle`, `agentic`) functional
- All four output formats (`json`, `markdown`, `sarif`, `junit`) produce conforming output
- All six MCP tools implemented and tested
- Source locations from framework dev metadata, end to end on `--build` and loopback dev servers
- Large-chunk module breakdowns from the same-origin source maps a URL serves
- Exit code contract honored
- Config file resolution working with documented precedence

### Quality

- Performance budgets met on reference hardware
- Test coverage above 80% for the audit, score, prioritize, diff, and normalization modules (not enforced: CI's floor is 76% across the codebase)
- Integration tests covering each input mode, each output format, and each MCP tool (partly met: the suite drives `--build`, the JSON, SARIF and JUnit outputs, and two MCP tools)
- Zero `any` types in the public API surface
- All four logged technical debt items resolved (build flag wired, Result type consistent, single Chrome instance, axe effort estimation)

### Documentation

- README with installation, quickstart, and all commands
- This spec, the architecture spec, the schemas spec, and the report template spec all current
- Findings catalog populated for all rules that ship
- ADRs for any architectural decisions made during implementation
- CHANGELOG.md with v1.0.0 entry

### Distribution

- Published to npm as `@ku5ic/foxhole`
- Binary available globally via `npm install -g @ku5ic/foxhole`
- Node 24 LTS minimum, tested on 24 and 26
- macOS, Linux, and Windows tested in CI (not met: CI runs Linux only)

## 16. Out of scope, deferred with intent

Captured here so the deferral is explicit and the reason is recorded.

| Feature                                    | Deferred to      | Reason                               |
| ------------------------------------------ | ---------------- | ------------------------------------ |
| Crawling                                   | v2               | SPA crawling deserves its own design |
| `--push` and hosted layer                  | Phase 2+ post-v1 | Zero infra cost until paying users   |
| LLM narrative synthesis                    | Hosted Pro tier  | Cost, latency, reliability           |
| Repo-aware analysis (component usage, AST) | Hosted Pro tier  | Heavy dependency, paid feature       |
| Plugin API                                 | Post-v1          | Wait for real demand                 |
| Web dashboard                              | Hosted Pro tier  | Out of CLI scope                     |
| Auto-fix codemods                          | Separate product | Trust and scope                      |
| Visual regression                          | Out of scope     | Different problem class              |
| i18n of output                             | Post-v1          | Scope                                |
| Browser extensions other than Chromium     | Post-v1          | Lighthouse is Chromium-only anyway   |

## 17. Open questions

These are questions whose answers go in the architecture spec, the schemas spec, or a phase spec. They are listed here so they are not forgotten.

All six are resolved in architecture spec section 13:

1. MCP server invocation: the `foxhole mcp` subcommand.
2. Internal static server: `serve-handler` on Node's `http` module.
3. Source map resolution library: `@jridgewell/trace-mapping`.
4. Lighthouse integration: the programmatic `lighthouse` package.
5. Findings catalog format: TypeScript.
6. Pages affected: `Fix.pages_affected`, derived from `finding_ids`.

## 18. Change control

This document is versioned in git alongside the code. Changes to sections 2 (Goals), 3 (Non-goals), 5 (CLI surface), 9 (Output), 11 (Exit codes), 13 (Performance budgets), or 15 (Acceptance criteria) require an ADR.

Changes elsewhere can be made directly with a clear commit message.
