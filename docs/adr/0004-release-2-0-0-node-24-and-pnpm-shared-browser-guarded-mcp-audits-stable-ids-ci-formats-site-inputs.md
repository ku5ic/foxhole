# 4. Release 2.0.0: Node 24 and pnpm, shared browser, guarded MCP audits, stable IDs, CI formats, site inputs

Date: 2026-12-17

## Status

Accepted

## Context

Foxhole 1.0.8 ran on Node 20, which reached end of life on 2026-04-30, sat a major behind on six packages, and carried 40 npm audit advisories. Code audits during this release found that a run with a crashed check still passed, `--build` finding IDs never matched across runs, every page launched its own Chromium, audited pages ran without the Chromium sandbox, and an agent could steer an MCP audit at private addresses. Users could not audit pages behind a login, content that renders late or after a click, or a whole site without listing every route. An architecture audit at the end of the release found that only the engine and runner import rules were gated, and that adding one audit setting edited five or six files (609b2ff, 9dc7663, 69e6433).

Each decision below names the commit that made it. Dropping Node 20 and 22, the new finding IDs, exit 2 on partial runs and the MCP input changes break consumers, so this is a major release.

## Decision

### Toolchain: pnpm, Node 24, TypeScript 7, Changesets 3

We build with pnpm, its version set in the workflows rather than a `packageManager` field, so Dependabot can read the lockfile, as Nuka UI does (9b53897). `engines.node` is `>=24`, since Node 20 is end of life and lighthouse 13.8 needs Node 22.19, and `@types/node` follows the floor (85aea5d). TypeScript 7 compiles and type-checks; an alias keeps TypeScript 6 for typescript-eslint, which peers `typescript <6.1`. The two compilers' declarations differ only in member order and `unknown | undefined` collapsing to `unknown` (130d424). Releases go through Changesets 3 and `changesets/action` v2, publishing with pnpm over OIDC, so the npm upgrade step and `prepublishOnly` go (16930a5). The first OIDC publish through pnpm has not run yet; it is unconfirmed until this release publishes.

- Rejected: keeping npm, the cheapest option; the switch matches Nuka UI's toolchain (9b53897).

### Project skills removed

The eight skills in `.claude/skills/` had drifted from the code and are deleted; CLAUDE.md and the specs carry the rules, and the severity fallback tables moved into `docs/spec/findings-catalog.md` (4226789).

### One Chromium per worker, shared with Lighthouse

Each concurrency worker launches one Chromium with a remote-debugging port and reuses it for its pages, relaunching it if it disconnects; each page gets a fresh context and loads once, with the bundle listener attached before that navigation. Lighthouse connects to the same Chromium over the port (`src/runner/index.ts`, `src/runner/browser.ts`). A five-route `--build` audit went from 12.195 s to 6.393 s (2aa0474). This is the shared browser ADR 2 (ADR-005) described; until this release each URL launched its own Chromium.

### Sandbox on by default

Chromium launches with `chromiumSandbox: true` and binds its server to loopback, because Playwright adds `--no-sandbox` otherwise and audited pages are untrusted. `--no-sandbox` and `FOXHOLE_NO_SANDBOX=1` opt out, for root in a container (e895ffe).

### MCP audits refuse non-public addresses

For MCP audits, Chromium goes through a local proxy that resolves each destination, refuses private, link-local, CGNAT, multicast, NAT64 and 6to4 ranges, and connects to the address it checked, so redirects and Lighthouse's tab are covered (ad0fd66). Loopback is reachable only when asked for by name or literal address; a public name resolving to loopback is refused as DNS rebinding, and WebRTC cannot skip the proxy (d22661f). `allow_private_network: true` in the config lifts it. The CLI audits whatever its user points it at.

### Finding IDs hash the page path, in full

IDs hash the page's path and query instead of its origin, and the full selector or detail instead of a 64-character slice; a repeat gets an occurrence-indexed rehash (2eb61bd). Two `--build` runs on different ports now match. A 1.x report never compares with a 2.x one.

### A run with an errored page or check fails

Any errored page or errored requested check makes `passed` false and `foxhole run` exit 2 after writing the report, and `diff` counts nothing on an errored page or check as a regression or resolution (a71c124).

### Lighthouse 13 savings audits are findings

Lighthouse 13 scores its opportunities as `metricSavings`, so performance audits in that mode with a score below 1 become findings, reversing ADR 2's (ADR-009) rule that `metricSavings` audits are never findings. A `runtimeError` lhr errors the category, and the catalog drops 13 audits Lighthouse 13 removed (8664465). An uncatalogued performance audit takes its severity from its weight in the performance score and links its docs (8b5866c). A catalogued one is minor when Lighthouse estimates no savings and the metrics it affects already pass, so a page Lighthouse scores 100 no longer fails the threshold on these audits alone.

### Report formats beyond Markdown and JSON

`--output sarif` (2.1.0) and `--output junit` join Markdown and JSON, and inside GitHub Actions foxhole writes annotations and a job summary (25a2f8d). `src/report/` holds all of them.

### MCP results and report handles

MCP tools return structured content with an output schema, set `isError` on failure, report progress per page, and take `urls` and `checks` as arrays (0a3eb5e). Audit tools return a `report_id`; the server keeps the last 20 reports in memory, and follow-up tools take a `report_id` or a `report_path` inside the working directory instead of report JSON (7fe5d4e).

### Site-scale inputs, still no crawler

`--sitemap` audits the same-origin page URLs a sitemap lists, following a sitemap index one level, capped by `--max-urls` (f4f5eb8). A sitemap is a list the site publishes and foxhole follows no links, so ADR 2's (ADR-008) no-crawling decision holds. `--wait-for` and config page actions audit late or interactive states; perf is skipped after actions because Lighthouse's snapshot mode scores no performance metric (9dc7663). `--header` and `--storage-state` audit pages behind a login. Headers reach only the audited origin outside Lighthouse, which has no per-origin option, and MCP sends config headers only to `header_origins` (609b2ff). `run --baseline` marks known findings accepted and leaves them out of the score, and `compare --fail-on-new` gates on new findings by severity (80695c1).

### Architecture gates and one owner per setting

dependency-cruiser checks folder direction, import cycles (type-only imports included), the stable-dependencies metric and a cap on a module's dependents, in `pnpm run check` (72a790d, 203eff8). It owns the rule that `src/cli/` and `src/mcp/` never import `src/runner/`; ESLint keeps the engine-package rules, which need type-only exceptions. dependency-cruiser 18.9 accepts TypeScript `<7 || >=7.1`, so it parses through the TypeScript 6 alias. ESLint caps files at 500 lines, functions at 50 and parameters at 4 in `src/` (1077f90), and turns on strict boolean checks, `erasableSyntaxOnly`, `noPropertyAccessFromIndexSignature` and `no-unsafe-type-assertion` everywhere (b3820f4, cf63841, f44b3ad, b6c85ae). Tests build Playwright and Lighthouse stand-ins through one exempt helper, `tests/helpers/fake.ts`.

Each piece of shared knowledge has one owner. `AuditSettings` in `src/config/resolve-options.ts` is every setting an audit runs with, every default filled; the CLI and MCP resolvers return it and the audit spreads it into the runner (8f7fc02). The check-category list comes from `checkCategorySchema` (369e258), `CatalogEntry` from the leaf `src/catalog/entry.ts` (1859461), and JSON files are read through `readJsonFile` (519c1a9). `src/cli/` keeps only Commander wiring, output and exit codes; `resolveCliAuditOptions` and `compareVerdict` hold what it decided before (198c944). `src/runner/index.ts` splits its queue, session pool and timeout into their own files (1115255). The runner reports through a `RunnerLog` its caller passes, and `FOXHOLE_DEBUG` is read once when that logger is built (db66907, b68344c, 3fc62d2).

- Rejected: keeping only the ESLint import patterns, the cheapest option. They cannot see cycles or the stability metrics, and the folder rules beyond the runner went unchecked.

### Source locations, rule docs and engine detail

Every finding had `source: null`, and no report linked a rule's documentation. Each finding now carries what an agent needs to write the fix, all from data the engines and frameworks maintain. axe and Lighthouse findings link their rule's docs, axe's built from the installed axe-core version, and axe's per-element failure summary becomes `detail` (1f518ba, ae8737b, 1ab3a90). The axe and semantic runners read each element's source from Svelte 5, React 18 and Vue 3 dev metadata inside the page, since a selector can't find the element again afterwards, and `src/audit/` verifies each candidate against the working directory before it becomes `source` (9e79381, 41c6313). A large chunk's `detail` lists its five biggest original modules from its source map, fetched through the browser from the audited origin only (e3a0b1c, 8b0f7f5). Markdown shows the snippet and SARIF points at the file (a6925c5). `--source-maps off` turns the reads and fetches off (e6d7c81).

- Rejected: hand-written fix examples per rule, which go stale as the engines change.
- Rejected: compiling a real Svelte component in the tests, which makes svelte a dependency. Hand-written fixtures set the same metadata a dev build sets (74a4dff).

### An opt-in agentic check

Lighthouse 13.8 scores whether AI agents can use a site, and foxhole dropped the result. `--checks agentic` reports its four audits that can fail (18a31e3, 3d6a91e). It is off by default because it requests files such as `/llms.txt` and few sites target agents yet. perf and agentic share one Lighthouse run per page. The accessibility tree audit repeats axe rules, so it is left out when a11y runs, and layout shift stays in perf. WebMCP is turned on only for this check, so other checks audit the browser visitors have (03af7d6). Lighthouse follows a manifest link the site publishes to any host; the MCP guard covers that fetch (c814244), and the CLI does not restrict it.

- Rejected: a second Lighthouse run for agentic, the simpler option. On a local site it took 8.2 s against 9.7 s for a full run.
- Rejected: reporting these audits under perf. They measure no performance and would lower existing scores.

## Consequences

- Consumers on Node 20 or 22 stay on 1.x.
- Saved 1.x reports cannot be diffed against 2.x ones; teams re-baseline after upgrading.
- CI jobs that relied on exit 0 or 1 with a crashed check now get exit 2, containers running as root need `--no-sandbox`, and Ubuntu 23.10 and later need a `sysctl` setting before Chromium's sandbox starts.
- MCP clients pass arrays for `urls` and `checks` and refer to reports by `report_id` or `report_path`.
- More Lighthouse opportunities surface as findings, so 2.x performance scores can be lower than 1.x scores for the same page.
- With `perf` or `agentic`, and `--header`, Lighthouse sends the headers to every host the page loads from; `docs/usage.md` says so.
- The first pnpm OIDC publish is unconfirmed until this release runs `release.yml`.
- `PageResult.categories` has five entries, so a consumer that assumed four has to change.
- `source` appears only for dev builds served from loopback; production URLs keep `source: null`.
- A new audit setting is one field on `AuditSettings` and its resolvers; a change that breaks folder direction, adds a cycle or grows a function past 50 lines fails `pnpm run check`.
- dependency-cruiser's metric rules exempt edges inside a folder, edges out of `src/cli/` and `src/mcp/`, and three named modules, each with its reason in `.dependency-cruiser.js`.
