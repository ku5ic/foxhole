# Foxhole architecture spec

Version: 1.0.0
Status: Draft, pending review
Owner: Sinisa
Last updated: 2026-04-30
Depends on: docs/spec/product.md

This document is the engineering design for Foxhole v1. It defines module boundaries, interfaces, the execution model, and the rules that govern how components fit together. The product spec describes what Foxhole does. This document describes how it is built.

Implementation details (specific function signatures, library version pins, exact file contents) belong in phase specs, not here.

## 1. Module boundaries

The folder structure from the product spec is the architecture. Each top-level module under `src/` owns one concern and is forbidden from leaking that concern across boundaries. Cross-module communication goes through typed interfaces defined in `src/types/`.

### 1.1 `src/cli/`

Owns: argument parsing, flag validation, config resolution, command dispatch, exit code mapping.

Does not own: audit logic, rendering, MCP transport. The CLI is a thin shell that builds the orchestrator's options (`BuildAuditOptions`) and hands them to it.

Key files:

- `index.ts`: entry point, sets up Commander, dispatches to commands
- `commands/run.ts`, `commands/compare.ts`, `commands/report.ts`, `commands/init.ts`, `commands/mcp.ts`: one file per command, each builds its input and calls the appropriate orchestrator function
- `options.ts`: the `run` command's option type
- `action.ts`: the one place that maps a command's result or error to an exit code
- `github.ts`: writes GitHub Actions annotations and the job summary

The CLI never imports from `runner/`. It imports from `audit/` (the orchestrator), `config/` (for resolution), `report/` (to render and write output), and `types/`.

### 1.2 `src/runner/`

Owns: executing audit checks against a loaded page, returning normalized `Finding[]` and category-specific raw data (perf metrics, bundle stats).

Does not own: scoring, prioritization, rendering, orchestration across pages. Runners are stateless executors of a single check against a single page.

Key files:

- `index.ts`: exports `runAudit`, the concurrency harness (`runWithConcurrency`), `emptyMetrics` and `CHECK_ORDER`; it navigates each page and runs its checks from the `CHECK_RUNNERS` table. A formal `Runner` interface is the intended design but is not yet implemented.
- `options.ts`: the `RunnerOptions`, `BrowserSession` and `PageContext` types, a leaf so split-out runner modules never import `index.ts`
- `session-pool.ts`: one browser session per worker, relaunched when it disconnects
- `lighthouse-queue.ts`: the serial Lighthouse queue, its per-run timeout and grace period
- `timeout.ts`: `withTimeout`, which errors a check whose engine does not finish in time
- `browser.ts`: launches Chromium, creates pages, waits for page readiness, and runs `--wait-for` and config actions
- `lighthouse.ts`, `axe.ts`, `semantic.ts`, `bundle.ts`: one file per runner, each exposes a typed async function. They do not yet implement a shared `Runner` interface.

Runners import from `runner/` itself, `catalog/`, `errors.ts` and `types/`. They never import from `audit/`, `report/`, or `cli/`.

### 1.3 `src/audit/`

Owns: orchestration of runners across pages, score calculation, fix prioritization, summary generation, run-to-run diffing.

Does not own: how checks are executed, how output is rendered, how MCP tools are exposed. The audit module is the glue between runners and consumers.

Key files:

- `index.ts`: the orchestrator, `buildAuditReport`, which takes `BuildAuditOptions`, serves a `--build` directory, reads a `--baseline` report, and returns an `AuditReport`
- `score.ts`: pure functions for computing category and overall scores from findings
- `prioritize.ts`: pure functions for ranking and deduplicating fixes across pages
- `summarize.ts`: pure functions for generating the deterministic summary string
- `diff.ts`: pure functions for comparing two `AuditReport` instances and producing a `RunDiff`
- `agent-output.ts`: pure functions that cap finding text, and findings per page or per `RunDiff` list, in the audit tools, `generate_report` and `compare_runs`
- `read-report.ts`: reads and validates a saved report file
- `report-store.ts`: the MCP server's in-memory cache of recent reports

`score`, `prioritize`, `summarize`, `diff` and `agent-output` are pure: no I/O, no browser, no filesystem. They import a few constants and helpers from `runner/` (`MAX_TOTAL_JS_BYTES`, `pageKey`, `emptyMetrics`). `read-report` reads files and `report-store` holds state, so the scoring and prioritization logic stays testable with fixture inputs.

### 1.4 `src/server/`

Owns: the internal static HTTP server used by `--build` mode.

Does not own: anything else. This module exists solely to serve a build directory on a local port for the duration of an audit run.

Key files:

- `static.ts`: server lifecycle (start on a dynamic loopback port, serve files with clean URLs, shutdown); there is no SPA fallback

### 1.5 `src/report/`

Owns: rendering an `AuditReport` as Markdown, JSON, SARIF 2.1.0, JUnit XML, or GitHub Actions workflow commands.

Does not own: scoring, audit logic, anything that mutates report data. The renderer is a pure transformation from structured data to a string.

Key files:

- `index.ts`: `renderReport`, which picks the renderer for an `--output` format
- `markdown.ts`: the Markdown report, and the shorter summary written to a GitHub Actions job summary
- `sarif.ts`, `junit.ts`: the CI formats
- `github.ts`: annotation lines for GitHub Actions; `cli/github.ts` writes them and the job summary
- `labels.ts`, `xml.ts`, `errored-checks.ts`, `requested.ts`: helpers the renderers share

The Markdown report is built in code; `templates/report.md` is not read by any renderer.

The renderer never reaches back into runners, browser state, or filesystem. Its input is an `AuditReport`, its output is a string.

### 1.6 `src/mcp/`

Owns: MCP protocol transport and tool handler wiring.

Does not own: audit logic, scoring, rendering. MCP tool handlers are thin adapters that translate MCP tool inputs into orchestrator calls and orchestrator outputs into MCP tool responses.

Key files:

- `index.ts`: server setup, stdio transport wiring, tool registration
- `tools/*.ts`: one file per tool, each is a thin handler that calls into `audit/` or `report/`

### 1.7 `src/config/`

Owns: loading and validating config files, merging CLI flags with config and defaults, producing a normalized config object.

Does not own: how config is consumed downstream. This module produces a typed config; everything else accepts it as input.

Key files:

- `discover.ts`: picks the config file: the `--config` path, or `foxhole.config.json` in the working directory
- `load.ts`: JSON parsing and Zod validation of one file
- `defaults.ts`: the canonical default values
- `schema.ts`: the Zod schema for the config file
- `resolve-options.ts`, `resolve-targets.ts`, `resolve-mcp-options.ts`: merge flags or MCP inputs with the config and defaults
- `validate.ts`, `cwd-path.ts`: value checks, and paths an MCP caller may name inside the working directory
- `auth.ts`, `sitemap.ts`: `--header` and `--storage-state`, and `--sitemap` targets

### 1.8 `src/types/`

Owns: all shared type definitions. The contracts that bind the modules together.

Does not own: any runtime code. Types only.

This is where `Finding`, `AuditReport`, and every other shared data type lives, derived from the Zod schemas in `schema.ts`. Module options such as `BuildAuditOptions` and `RunnerOptions` live next to the function that takes them.

## 2. The runner interface

The runner interface is the dependency inversion line. The orchestrator depends on this interface, not on Lighthouse, axe-core, or Playwright. Implementations are interchangeable.

> **Implementation status:** The `Runner` interface, `RunnerContext`, and `RunnerResult` shapes below represent the intended design. The current implementation uses individual runner functions (`runAxe`, `runLighthouse`, `runSemanticChecks`, `runBundleChecks`) without a formal interface or registry. `RunnerContext.signal` (AbortSignal) and `RunnerContext.buildRoot` are not yet threaded through. The shapes here are the target; see section 4.4 and the runner deferred items in PHASES.md.

### 2.1 Shape

```typescript
export interface RunnerContext {
  page: Page; // Playwright Page, already navigated and waited
  url: string; // canonical URL of the current target
  buildRoot: string | null; // filesystem path when in --build mode, null otherwise
  signal: AbortSignal; // cancellation, honored by all runners
}

export interface RunnerResult {
  findings: Finding[];
  metrics?: Partial<PerformanceMetrics>; // perf runner populates this, others may not
  status: "ok" | "errored";
  error?: { message: string; stack: string | null };
}

export interface Runner {
  category: CheckCategory;
  run(context: RunnerContext): Promise<RunnerResult>;
}
```

### 2.2 Contract

Every runner must:

1. Accept a `RunnerContext`. Never launch its own browser, never re-navigate the page, never assume anything about wait state beyond what the orchestrator guarantees.
2. Return a `RunnerResult` with normalized `Finding` objects. Never return raw axe nodes, raw Lighthouse audits, or raw network entries. Normalization happens inside the runner before returning.
3. Honor `signal.aborted`. Long-running work (Lighthouse especially) must check the signal and bail out cleanly.
4. Catch its own errors and return `status: "errored"` with the error captured. Throwing escapes the runner contract and is a bug.
5. Be stateless across invocations. Two calls to the same runner with the same context must produce equivalent results (modulo Lighthouse variance, which is a known tradeoff).

### 2.3 Why this shape

The orchestrator code is then trivial:

```
for each runner in selectedRunners:
  result = await runner.run(context)
  collectFindings(result)
  if result.status === "errored":
    markCategoryAsErrored(runner.category, result.error)
```

Adding a new check (security, SEO, etc.) post-v1 is a matter of writing a new runner that satisfies this interface and registering it. No orchestrator changes required.

## 3. Data flow

The full sequence from `foxhole run --url https://example.com` to rendered output:

1. `cli/index.ts` parses argv with Commander, dispatches to `cli/commands/run.ts`.
2. `commands/run.ts` finds the config file with `config/discover.ts`, then calls `resolveCliAuditOptions` (`config/resolve-cli-options.ts`), which resolves the targets (a sitemap included) and auth, and merges flags, config and defaults, validated through Zod. The MCP tools do the same through `resolveMcpAuditOptions`.
3. `commands/run.ts` builds `BuildAuditOptions` and calls `audit/index.ts` (the orchestrator).
4. The runner launches one Chromium per worker via `runner/browser.ts` (one worker unless `--concurrency > 1`), reused for that worker's pages and relaunched if it disconnects.
5. For each target URL (sequentially by default, parallel if `--concurrency > 1`):
   a. Open a new page in a fresh context (isolated cookies, isolated cache)
   b. Navigate, wait for `networkidle + 500ms` (a network that never goes idle logs a warning and the loaded page is audited), then any `--wait-for` selector and config actions
   c. Run the requested checks against this page (see execution model in section 4)
   d. Close the page context
6. The orchestrator collects per-page `PageResult` objects.
7. `audit/score.ts` computes scores, `audit/prioritize.ts` computes the fix list, `audit/summarize.ts` writes the summary string. All pure functions.
8. The orchestrator assembles the `AuditReport` and tears down the browser.
9. `report/index.ts` renders the report in the `--output` format: `markdown`, `json`, `sarif`, or `junit`.
10. `commands/run.ts` writes to the output destination (stdout or file) and returns an exit code based on `AuditReport.meta.passed` and the threshold.

The MCP path is identical from step 3 onward. Only the entry point differs. This is the architectural payoff of keeping the orchestrator pure.

## 4. Execution model

### 4.1 Single browser, single context per page

One Chromium per concurrency worker (`createSessionPool` in `runner/session-pool.ts`), launched with a remote-debugging port, reused for each of the worker's pages, and relaunched if it disconnects. One `BrowserContext` per audited URL, created fresh and torn down after the page is audited. Within a context, one `Page`. Lighthouse connects to the same Chromium over the debugging port, so a worker never starts a second browser.

### 4.2 Checks per page

Each page loads once. Checks run one after another in a fixed order: a11y, perf, semantic, bundle, agentic.

- axe and semantic read the loaded page.
- Bundle records the page's responses during its one navigation (its listener is attached before `goto`), then measures them.
- Lighthouse takes the worker's CDP port, not the `Page`. It opens the URL in its own tab, with its own throttling and navigation, through a queue in `runner/lighthouse-queue.ts` that lets one Lighthouse run at a time in the process. perf and agentic share the page's one run through `PageContext.lighthouse()`, which asks Lighthouse only for the requested checks' categories.
- After config actions changed the page, a check whose `CHECK_RUNNERS` entry has a `reloadsPage` reason is skipped with that reason. Only perf and agentic have one, since Lighthouse's own navigation cannot reach that state.

A check that was not requested does not run.

### 4.3 Page concurrency

By default, pages are audited sequentially. `--concurrency N` audits N pages in parallel.

Sequential is the default because:

- Lighthouse perf measurements are sensitive to CPU contention. Two Lighthouse runs in parallel produce noisy scores.
- Memory usage scales with concurrency. Some users will run on constrained CI runners.
- Predictable, debuggable runs are easier to reason about than parallel ones.

When `--concurrency > 1`, the runner starts N workers, each with its own Chromium, each running the full per-page sequence. Lighthouse runs one at a time across all workers, but multiple pages are in flight at once.

The orchestrator emits a warning to stderr when `--concurrency > 1` and `perf` is in the requested checks, reminding the user that perf scores will be noisier.

### 4.4 Cancellation

> **Implementation status:** Cancellation via `AbortSignal` and SIGINT handling are not yet implemented; `RunnerOptions` has no `signal` field. Timeouts exist per engine instead of per page: axe 60 s, Lighthouse 180 s per run, semantic 30 s, bundle 60 s, each erroring only its check, and `--wait-timeout` (default 30 s) bounds navigation, `--wait-for` and each action. The design below is the target.

All runners receive an `AbortSignal`. The orchestrator wires the signal to:

- The CLI's SIGINT handler (Ctrl+C cleanly tears down the browser)
- A configurable per-page timeout (default 60 seconds, fails the page with `status: "errored"`, run continues)
- The MCP server's tool call cancellation, if the client disconnects

Cancellation does not corrupt the report. Pages already audited are included; pages in flight at cancellation time are marked errored.

## 5. The normalization layer

This is the most important boundary in the codebase. The seam between vendor types (axe results, Lighthouse audits, network entries) and Foxhole types (`Finding`, `PerformanceMetrics`).

### 5.1 Rule

No code outside of `src/runner/` may import from `axe-core`, `lighthouse`, or any vendor type. The runner is the only place that knows what those libraries return. Everything downstream sees `Finding[]`.

This is enforced by `@typescript-eslint/no-restricted-imports` in `eslint.config.js`: `axe-core`, `lighthouse` and `playwright` value imports are an error outside `src/runner/` (Playwright launches only in `runner/browser.ts`). Type-only imports of the engines are banned outside `src/runner/` too; runner files other than `browser.ts` may import Playwright types. Folder direction is enforced by dependency-cruiser (`.dependency-cruiser.js`, `pnpm run deps`): `src/runner/` is off-limits to `src/cli/` and `src/mcp/`, the runner imports only runner, catalog, errors and types, and no import cycle is allowed, type-only imports included.

### 5.2 Where normalization lives

Each runner has a normalization function. `axe.ts` has `mapAxeViolationToFindings`, which returns one finding per affected node. `lighthouse.ts` has `mapLighthouseAuditToFinding`, which returns `null` for audits that do not map to findings, such as passing or informative audits.

These functions are pure. Tested in isolation against fixture inputs captured from real axe and Lighthouse runs.

### 5.3 What normalization includes

The runner is responsible for:

- Mapping vendor severity to Foxhole `Severity` (`critical`, `major`, `minor`)
- Mapping vendor effort hints to Foxhole `Effort` (`low`, `medium`, `high`), or applying the catalog default for that rule id
- Looking up the Foxhole rule id from the vendor rule id
- Pulling the authored `title`, `description`, and `recommendation` from the findings catalog
- Extracting the selector and impact text
- Setting `source: null`, and for axe and semantic findings attaching the element's source candidate, which `src/audit/` verifies (section 7)
- Setting the URL of the page being audited

If the vendor rule id is not in the findings catalog, the runner still emits a `Finding`: axe misses get a title and description foxhole writes itself, naming the rule, and a recommendation pointing at axe's rule list; Lighthouse misses keep the audit's own title and description, with a link to its docs. With `FOXHOLE_DEBUG=1`, `runChecks` logs one debug line per missing rule after each check.

## 6. Error handling and partial failure

### 6.1 Principle

A runner crashing must not crash the audit. The user gets a report showing what ran successfully and what did not. The architecture prioritizes "the audit ran, here is partial data" over "the audit failed, here is nothing".

This is the partial-failure semantics decision from the product spec discussion. It ripples through several places.

### 6.2 Status field on category summary

`CategorySummary` gains a `status` field:

```typescript
export interface CategorySummary {
  category: CheckCategory;
  status: "ok" | "errored" | "skipped";
  error: { message: string } | null;
  score: number; // 0 if errored or skipped
  findings_count: number; // 0 if errored or skipped
  critical_count: number;
  major_count: number;
  minor_count: number;
}
```

`skipped` means the check was not requested, or, with a reason in `error`, could not run on this page (perf or agentic after config actions). `errored` means the runner crashed. `ok` means the runner completed.

This is a schema change relative to the product spec's current types section. It is added to the schemas spec and the product spec is updated to reference the new shape.

### 6.3 Behavior

If a runner returns `status: "errored"`:

- The category is marked `errored` in the report
- The error message, with its cause chain, is included in the report; no stack trace is written anywhere
- The page score is computed from all findings via exponential decay (ADR 2); errored categories contribute no findings, so the page scores at least as high as it would with them, and `passed` is false instead
- The run does not pass, and `foxhole run` exits 2 after writing the report

If page navigation itself fails (the URL is unreachable, browser crashes mid-load):

- The page is marked errored in the report with status at the page level
- Other pages in the run continue
- The run does not pass, and `foxhole run` exits 2 after writing the report; with no errored page or check, the exit code is 0 or 1 by threshold

### 6.4 What gets logged where

stderr, unless `--quiet`:

- One progress line per page started, per check run, per check that errored (the page's report records the error either way), and per bundle resource that could not be measured
- The config file used and sitemap notes

stderr, always:

- Page failures, warnings (concurrency with perf, a network that never goes idle, a failed browser cleanup), and fatal errors

stderr, only with `FOXHOLE_DEBUG=1`:

- Vendor-rule-not-in-catalog lines

stdout:

- The report, and only the report. Never logs, never progress.

This separation is what makes Foxhole work in pipes (`foxhole run ... | jq`).

## 7. Source locations and source maps

Product spec section 10 is the behavior; this section is where each part lives.

### 7.1 Element sources: runners read, the audit verifies

1. The axe and semantic runners read a candidate inside their own `page.evaluate`, while the script still holds the element. A selector can't find it again afterwards: semantic selectors are bare tag names, and `sanitizeSelector` strips `>`. axe looks each node up by its raw `target`; a target inside a frame or a shadow root is not looked up, so its finding has no `source`.
2. The in-page reader, `src/runner/dom-source.ts`, walks up to the nearest element with Svelte, React 18 or Vue dev metadata and returns file, line, column (1-based) and, for Vue, the element's id. A getter that throws gives no candidate.
3. `parseSourceCandidate` checks the candidate against `sourceCandidateSchema` (`src/types/schema.ts`), bounded because the page sets it. A bad candidate is dropped on its own and never fails the check.
4. `makeFinding` stores it in `source_candidate`, a field of `RunnerFinding` outside the report schema.
5. `src/audit/source-location.ts` turns each candidate into `source` or drops it, and removes the field, so no report carries it. It reuses `resolvePathInsideCwd` from `src/config/cwd-path.ts`, and reads each file once per run.

### 7.2 Bundle chunks: the map names the modules

1. `src/runner/bundle.ts` records each script's map URL from its `sourcemap` header, or from the closing `sourceMappingURL` comment when the body was read. For a chunk over 200 KB with a map, it keeps the code, read from the original response in the response handler. A framework chunk sized from its `Content-Length` is read for this too, with no second request.
2. `src/runner/source-map.ts` loads the map through a page `createPage` opens with the audited page's setup, so headers and the network guard apply, and checks origin, redirects, `Content-Length` and encoding before reading the body.
3. `src/runner/chunk-contributors.ts` sizes each original module from the map's decoded segments, and the finding's `detail` lists the top five.

### 7.3 Library and caching

`@jridgewell/trace-mapping` parses maps. Maps are cached per run by URL, in `runAudit`, so pages sharing a bundle fetch its map once. Source files are read once per run in the audit's resolver. Neither cache outlives the run.

### 7.4 Failure modes

- A location or map that fails any check leaves `source` null or the detail empty, and the finding ships.
- `--source-maps on` warns once per failure, and `auto` logs at debug level; `sourceMapReport` in `src/runner/log.ts` picks the level for both.
- `--source-maps off` reads no metadata, keeps no chunk code and fetches no map.
- Maps on another origin are not fetched (product spec 10.3).

## 8. Internal static server

### 8.1 Lifecycle

When `--build` is used:

1. Orchestrator calls `server/static.ts` to start a server pointed at the build directory
2. Server binds an OS-assigned ephemeral port via `listen(0, "127.0.0.1")`
3. Server is started, returns its URL
4. Orchestrator constructs target URLs by joining the server URL with the paths from `--urls`
5. Audit runs as normal
6. Orchestrator calls server shutdown after the report is assembled

The server uses Node's `http` module with `serve-handler` ^6.1.8 as the request handler, configured with `public: absolutePath` and `cleanUrls` for every path except an explicit `.html` request, so `/login` serves `login.html` and `/index.html` answers 200 instead of a 301 Lighthouse would flag.

### 8.2 File serving behavior

`serve-handler` serves files found under the `public` directory. Requests for paths that do not map to an existing file receive a 404 (or a directory listing for directory paths, unless overridden). SPA fallback (rewriting unknown paths to `index.html`) is not configured and is not active. If your build requires SPA routing, the paths passed to `--urls` must correspond to static files or the audit will receive 404 responses.

### 8.3 Security

The server binds to `127.0.0.1` only, never `0.0.0.0`. The port is an OS-assigned ephemeral port. Path scoping and traversal prevention are provided by `serve-handler`'s path normalization relative to the `public` directory. The server is up only for the duration of the audit run.

This is a local development tool. It is not designed for hostile networks.

## 9. MCP server

### 9.1 Invocation

`foxhole mcp` is a CLI subcommand. It launches the MCP server on stdio and never exits until stdin closes.

Implemented in `cli/commands/mcp.ts`, registered in `cli/index.ts`. The command calls `startMcpServer()` from `mcp/index.ts`, which sets up the `@modelcontextprotocol/sdk` server, registers tool handlers from `mcp/tools/*.ts`, and starts the stdio transport.

### 9.2 Tool handlers

Each tool handler:

1. Validates the tool input against a Zod schema (input shapes defined in `mcp/tools/*.ts`)
2. Builds `BuildAuditOptions` (for audit-running tools) or loads a report by `report_id` or `report_path` (for `compare_runs`, `generate_report`, `get_prioritized_fixes`)
3. Calls the same orchestrator function the CLI calls
4. Wraps the result in the MCP response shape

The orchestrator is identical between CLI and MCP. There is no MCP-specific audit code. This is the architectural commitment that prevents the two surfaces from drifting.

### 9.3 State

The MCP server keeps nothing on disk and nothing between server runs. Within a run, `audit/report-store.ts` holds the last 20 audit reports in memory; audit tools return a `report_id`, and `get_prioritized_fixes`, `compare_runs` and `generate_report` take that id or a `report_path` to a JSON report inside the server's working directory. Persistent state remains a hosted-tier concern.

### 9.4 Concurrency

The MCP server can receive multiple tool calls in parallel and does not queue them. Each audit call launches its own browsers. Lighthouse runs one at a time across the process, through the runner's queue (section 4.2).

## 10. Configuration loading

### 10.1 Resolution sequence

The sequence is split across four locations:

- `config/load.ts::loadConfig`: reads, parses, and validates a single config file path it is given. Does not discover files or merge flags.
- `config/discover.ts::discoverConfig`: loads the `--config` file when given, otherwise `foxhole.config.json` in the current working directory if present. The two are never merged.
- `config/resolve-options.ts::resolveRunOptions`: merges CLI flags over config values and falls back to defaults from `config/defaults.ts`.
- `config/resolve-cli-options.ts::resolveCliAuditOptions` and `config/resolve-mcp-options.ts::resolveMcpAuditOptions`: run the steps below for each entry point and return `AuditSettings`, every setting an audit runs with, every default filled, plus the targets.

The full sequence:

1. `discoverConfig` loads the one config file, if any, via `loadConfig`
2. `resolveRunOptions` merges CLI flags over the loaded config, falling back to defaults from `config/defaults.ts`
3. The entry point's resolver adds the targets and auth, and returns `AuditSettings`, which `buildAuditReport` and the runner take as is

`resolveRunOptions` is pure; `discoverConfig` and `loadConfig` read files. The merge is shallow at the top level; arrays (`urls`, `checks`) are replaced wholesale, not concatenated. Concatenation is surprising; replacement is predictable.

### 10.2 Validation

Zod schema in `config/schema.ts`. Strict mode (no unknown fields). Helpful error messages on validation failure, pointing at the specific field and expected type.

The schema is the source of truth for the config shape. The TypeScript types in `types/` are derived from it via `z.infer`, not duplicated.

### 10.3 Path resolution

A relative `storage_state` in a config file resolves against the config file's folder (`config/auth.ts`). `out` is used as written, so it resolves against `process.cwd()`, as CLI flags do.

## 11. Logging and progress output

### 11.1 Channels

stdout is reserved for the report. The runner never writes output itself: it reports through the `RunnerLog` it is given (`src/runner/log.ts`, with `progress`, `warn` and `debug`), and the CLI and MCP pass `createStderrLogger` (`src/log.ts`), which writes every line to stderr. Fatal errors and the CLI's config and sitemap lines are written to stderr by the CLI itself.

### 11.2 What `--quiet` hides

`--quiet` hides progress lines (pages started, checks run, checks that errored, bundle resources not measured, config file used, sitemap notes). Page failures, warnings and fatal errors still print. MCP audits always run quiet. There is no debug flag; `FOXHOLE_DEBUG=1`, read once by `debugEnabledByEnv` when the logger is built, turns on catalog-gap lines. Debug output is for development, not for end users.

### 11.3 Format

Plain text, one line per message, no color. No spinners, no progress bars. Progress is one stderr line per significant event.

This is deliberately boring. Spinners look fine in a terminal, terrible in CI logs, and break if anything else writes to stderr at the same time.

## 12. Test strategy

### 12.1 Unit tests

Pure modules (`audit/score.ts`, `audit/prioritize.ts`, `audit/diff.ts`, `audit/summarize.ts`, runner normalization functions) are tested with fixture inputs and asserted outputs. Coverage target above 90% for these modules; CI enforces a 76% floor across the codebase (`vitest.config.ts`).

The findings catalog has tests asserting every entry has the required fields and that severity and effort values are valid. Catalog correctness is a structural check, not a content check.

### 12.2 Integration tests

`tests/integration/` runs a real browser against fixture pages from `tests/fixtures/static/` and local servers: `--build` audits through the built binary, `--wait-for`, config page actions, `--header` and `--storage-state`, the network guard, the binary's `--help`, `--version` and exit codes, and an MCP `run_accessibility_audit` on a build followed by `get_prioritized_fixes` by `report_id`.

Integration tests use a real Playwright browser. They run in CI on Linux only by default; local runs work on macOS and Windows. Cross-platform CI is part of the v1.0.0 acceptance criteria but does not gate every PR.

### 12.3 Snapshot tests

There are no snapshot tests. The Markdown, SARIF and JUnit renderers are tested with assertions on their output for fixture reports (`tests/report/`).

### 12.4 What is not tested

Lighthouse output stability is not tested. We assume Lighthouse works; we test our normalization of its output.

axe rule outputs are not tested. We assume axe works; we test our normalization.

Browser launch is not tested in unit tests; it is an integration test concern.

## 13. Resolutions to open questions from the product spec

The six open questions from section 17 of the product spec, resolved:

1. **MCP server invocation: subcommand or separate binary?** Subcommand. `foxhole mcp` launches the server. Single entry point, single distribution.

2. **Internal static server: Node `http` module or `serve-handler`?** `serve-handler` ^6.1.8, wrapping Node's `http` module, with `public` and `cleanUrls` (section 8.1).

3. **Source map resolution library: `source-map` or `@jridgewell/trace-mapping`?** `@jridgewell/trace-mapping`, when source maps are built; it is not a dependency yet (section 7).

4. **Lighthouse integration: programmatic via `lighthouse` package, or `lighthouse-ci` runner?** Programmatic via the `lighthouse` package, attached by CDP port to the worker's Chromium (section 4.1), so Lighthouse no longer starts a separate Chrome.

5. **Findings catalog format: TypeScript file, JSON, or YAML?** TypeScript. The catalog is loaded at runtime, type-checked at compile time, and benefits from autocomplete during authoring. JSON loses type safety; YAML adds a parser dependency for no benefit.

6. **How to express "this finding affects N pages" without bloating per-page arrays?** The `Fix` object in `prioritized_fixes` carries `finding_ids` (already in the schema) plus a derived `pages_affected: string[]` field. The per-page `findings` arrays remain authoritative; the prioritized list is a denormalized view. The schemas spec captures this explicitly.

## 14. Schema changes flagged by this spec

Two changes that flow from architectural decisions and need to land in the schemas spec:

1. `CategorySummary` gains `status: "ok" | "errored" | "skipped"` and an `error` field, `null` unless there is a message. Required for partial-failure semantics (section 6).

2. `Fix` gains `pages_affected: string[]`. Derived field, not authored. Required for the report's top-fixes table to show "affected pages: 3" without scanning the report.

Both are additive. No existing field changes type or meaning. Backward-compatible at the JSON level for any consumer that ignores unknown fields.

## 15. Open questions for the schemas spec

These remain to be resolved when the schemas spec is written:

1. Should `Finding.id` be globally unique within a report, or unique only within a page? Affects how prioritized fixes reference findings.
2. How are runner errors expressed at the report level when no findings exist for that category? Specifically, does an errored category have a `findings: []` or is it omitted?
3. What is the ID generation strategy for findings? Resolved in schemas spec section 2.

## 16. Change control

This document is versioned in git alongside the code. Changes to sections 1 (module boundaries), 2 (runner interface), 4 (execution model), 5 (normalization layer), 6 (error handling), 7 (source map pipeline), or 13 (resolutions) require an ADR.

Changes elsewhere can be made directly with a clear commit message.
