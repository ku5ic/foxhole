# Foxhole usage reference

How to install and run foxhole, every command, flag and config field, CI and MCP setup, and how audits handle credentials and private networks. What foxhole is for is in the [README](../README.md).

- [Install](#install)
- [Quick start](#quick-start)
- [Checks](#checks)
- [Commands](#commands)
- [Authenticated pages](#authenticated-pages)
- [Config file](#config-file)
- [Page actions](#page-actions)
- [CI](#ci)
- [MCP server](#mcp-server)
- [Network rules for MCP audits](#network-rules-for-mcp-audits)
- [SPA support](#spa-support)
- [Known limitations](#known-limitations)

---

## Install

```bash
npm install -g @ku5ic/foxhole
npx playwright install chromium
npx playwright install-deps chromium   # Linux only
```

Requires Node.js 24 or later.

---

## Quick start

```bash
foxhole run --url https://example.com                                 # one page
foxhole run --urls https://example.com/login,https://example.com/app  # SPA routes
foxhole run --build ./dist --urls /login,/dashboard                   # a local build, no server needed
foxhole run --sitemap https://example.com/sitemap.xml                 # same-origin pages from a sitemap, 50 by default
foxhole run --url https://example.com --output json --out audit.json  # save the report
foxhole compare before.json after.json                                # what regressed, what improved
foxhole report audit.json --output sarif                              # re-render a saved report
foxhole init                                                          # write foxhole.config.json
```

[example-report.md](example-report.md) shows the full report a run prints.

---

## Checks

`--checks` takes a comma-separated list. Without it, every check but `agentic` runs.

| Check      | Engine                               | Finds                                                                                                                                        |
| ---------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `perf`     | Lighthouse                           | LCP, CLS, FCP, TTFB, TBT and Max Potential FID, plus opportunities such as render-blocking resources                                         |
| `a11y`     | axe-core on the rendered DOM         | Violations mapped to WCAG clauses, ranked by severity, each with a recommendation                                                            |
| `semantic` | Foxhole's own checker                | Multiple h1, fake buttons with no keyboard access, interactive elements with no accessible text                                              |
| `bundle`   | Network capture on page load         | Total JS over 500 KB, single chunks over 200 KB (framework or application), total CSS over 100 KB, HTTP on HTTPS                             |
| `agentic`  | Lighthouse's agentic browsing audits | An invalid `llms.txt` or agent manifest, WebMCP forms with an invalid schema, and, when `a11y` is not requested, accessibility tree problems |

`agentic` runs only when named, as in `--checks perf,a11y,semantic,bundle,agentic`. With `perf` it shares one Lighthouse run; without `perf` it takes a single run whatever `--perf-runs` says. A site with no `llms.txt` (a 404) gets no finding for it.

Besides the page, `agentic` requests these from the site:

- `/robots.txt` and `/llms.txt`
- any agent manifest that `robots.txt` (`Agentmap:`), a `<link>` tag or a `Link` header names
- `/.well-known/ard.json`, then `/.well-known/ai-catalog.json`, until one manifest loads

The CLI follows a manifest link wherever it points, another host or a local port included. MCP audits hold it to their [network rules](#network-rules-for-mcp-audits). These requests carry no `--header` values.

Bundle analysis needs no build stats file. It measures what the browser downloads, from a live URL or a local build served by `--build`.

---

## Commands

### `foxhole run`

Runs an audit against a URL, a list of URLs, a sitemap, or a local build directory.

```
Options:
  --url                Single target URL
  --urls               Comma-separated list of URLs or paths (SPA routes)
  --build              Path to a static build directory, serves on an internal port (requires --urls)
  --sitemap            Sitemap or sitemap index URL; audits its same-origin page URLs
  --max-urls           Most pages a --sitemap run audits (default: 50)
  --checks             Subset of checks to run: perf, a11y, semantic, bundle, agentic (default: all but agentic)
  --output             Output format: markdown | json | sarif | junit (default: markdown)
  --out                File path for output (default: stdout)
  --config             Path to foxhole.config.json
  --threshold          Exit with code 1 if overall score drops below this value
  --throttling         Lighthouse throttling preset: desktop, mobile, or none (default: none)
  --concurrency        Number of URLs to audit in parallel (default: 1)
  --perf-runs          Lighthouse runs per page, 1 to 10; the median run is reported (default: 1)
  --exclude-framework  Exclude framework JS findings from score computation
  --no-sandbox         Run Chromium without its sandbox (FOXHOLE_NO_SANDBOX=1 does the same)
  --baseline           Earlier JSON report; findings it already has are accepted and left out of the score
  --source-maps        Source locations and source map reads: auto, on (warn on each failure), or off (default: auto)
  --header             HTTP header as name:value, repeatable (see Authenticated pages)
  --storage-state      Playwright storage state file whose cookies the audit sends
  --wait-for           CSS selector every page must show before checks run
  --wait-timeout       Milliseconds for navigation, --wait-for and each config action (default: 30000)
  --quiet              Suppress progress output to stderr
```

Chromium runs sandboxed, because audited pages are untrusted content. Running as root, as in many CI containers, Chromium can't start its sandbox; pass `--no-sandbox` there, or set `FOXHOLE_NO_SANDBOX=1` for the MCP server.

Ubuntu 23.10 and later, GitHub's Ubuntu runners included, also keep Chromium from starting its sandbox. `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` allows it until the next reboot, for every program on the machine. `--no-sandbox` works there too.

### `foxhole compare`

Diffs two saved audit results and outputs the diff as JSON. Shows regressions, improvements, and net score delta (`after.score - before.score`).

```bash
foxhole compare ./before.json ./after.json

# Gate CI on any score regression: exit 1 if score dropped
foxhole compare ./before.json ./after.json --threshold 0

# Require a minimum improvement: exit 1 if score did not rise by at least 5
foxhole compare ./before.json ./after.json --threshold 5

# Exit 1 if the after run has any new major or critical finding
foxhole compare ./before.json ./after.json --fail-on-new major
```

To adopt foxhole on a site with existing issues, save one JSON report and pass it to later runs as `--baseline`. Findings already in it are marked `accepted`, tagged in the Markdown report and left out of the score, so `--threshold` fails only on new ones.

### `foxhole report`

Renders a report from a saved JSON result without re-running the audit. Output goes to stdout; use shell redirection to write to a file.

```bash
foxhole report ./audit.json
foxhole report ./audit.json --output json > ./audit-rerendered.json
foxhole report ./audit.json --output sarif > ./audit.sarif
```

### `foxhole init`

Creates a `foxhole.config.json` in the current directory. Prompts interactively before overwriting an existing file.

### `foxhole mcp`

Starts the MCP server over stdio. See [MCP server](#mcp-server).

---

## Authenticated pages

`--header "Authorization: Bearer $TOKEN"` (repeatable) and `--storage-state state.json` audit pages behind a login. The storage state file is the one Playwright's `browserContext.storageState({ path })` writes; its cookies follow normal cookie rules. Cookies go in the storage state file, not a `Cookie` header.

axe, semantic and bundle checks send headers only to the audited page's origin, and to every hop of a redirect its requests start, including a hop to another host. Lighthouse has no per-origin option, so with `perf` or `agentic` it sends them to every host the page loads from, third-party scripts and CDNs included. Header values never appear in logs or reports. The storage state's `localStorage` reaches the axe, semantic and bundle checks, but not Lighthouse.

---

## Config file

Store project settings in `foxhole.config.json`. CLI flags always take precedence over config values.

```json
{
  "urls": ["https://example.com/login", "https://example.com/dashboard"],
  "checks": ["perf", "a11y", "semantic"],
  "output": "json",
  "out": "./audit.json",
  "threshold": 80,
  "throttling": "none",
  "concurrency": 1,
  "perf_runs": 1,
  "exclude_framework": false,
  "source_maps": "auto",
  "headers": { "x-preview-token": "..." },
  "header_origins": ["https://example.com"],
  "storage_state": "./auth/state.json",
  "wait_for": "main",
  "actions": {
    "https://example.com/dashboard": [
      { "action": "fill", "selector": "#search", "value": "invoices" },
      { "action": "click", "selector": "#apply" },
      { "action": "wait", "selector": ".results" }
    ]
  }
}
```

```bash
foxhole run --config foxhole.config.json
```

Config is also auto-discovered from the current working directory when `--config` is not set.

All fields are optional. Unknown fields cause a validation error. `storage_state` is relative to the config file. Any `--header` flag replaces the config's `headers`. MCP audits use the config's `storage_state`, and its `headers` only when every audited URL's origin is in `header_origins`, since the agent picks the URLs; otherwise they go without headers. With `perf` or `agentic`, Lighthouse then sends those headers to every host the page loads from, as it does for the CLI; `header_origins` limits which targets get headers, not which hosts Lighthouse reaches.

Set `url` or `urls`, not both. A `--url` or `--urls` flag, or an MCP tool's `url` or `urls` input, replaces both config fields.

---

## Page actions

`actions` audit a page in the state a user reaches: each key is a `url` or `urls` entry as written, and its steps (`click`, `fill`, `wait` for a selector) run in order after the page loads and before the checks. Lighthouse loads each page itself, so `perf` and `agentic` are skipped on a page with actions, and the report says why. When a flag or MCP input replaces the targets, the config's `actions` apply only to a target written the same as one of their keys.

---

## MCP server

`foxhole mcp` serves the audit as MCP tools over stdio. In Claude Code, register it for all your projects:

```bash
claude mcp add --scope user --transport stdio foxhole -- foxhole mcp
```

Any other MCP client:

```json
{
  "mcpServers": {
    "foxhole": { "type": "stdio", "command": "foxhole", "args": ["mcp"] }
  }
}
```

| Tool                      | Returns                                                           |
| ------------------------- | ----------------------------------------------------------------- |
| `run_full_audit`          | A complete AuditReport for one or more URLs                       |
| `run_accessibility_audit` | Each page's status, error and a11y findings                       |
| `run_performance_audit`   | Each page's status, error, metrics and findings                   |
| `get_prioritized_fixes`   | A ranked fix plan, filtered by severity, category, page or limit  |
| `compare_runs`            | Regressions, improvements and the score delta between two reports |
| `generate_report`         | A report rendered as Markdown, JSON, SARIF or JUnit XML           |

The three audit tools (`run_full_audit`, `run_accessibility_audit`, `run_performance_audit`) load `foxhole.config.json` from the server's working directory on each invocation. A `config` input may name only that root file; MCP audits refuse any other config. Tool input takes precedence over config, which takes precedence over built-in defaults. `urls` and `checks` are JSON arrays (`["https://example.com/", "https://example.com/about"]`, `["a11y", "perf"]`). A `build` input names a static build directory inside the working directory to serve; `urls` are then paths in it, such as `["/index.html"]`.

Each audit returns a `report_id`. The server keeps its last 20 reports, so `get_prioritized_fixes`, `compare_runs` and `generate_report` take a `report_id`, or a `report_path` to a JSON report inside the working directory, instead of the whole report.

Every tool declares an output schema and returns its result as `structuredContent` as well as text. A failed call comes back with `isError: true` and an `error` message. Audit tools send a progress notification as each page finishes when the client passes a progress token.

### Claude Code scopes

The command above registers foxhole for every project with `--scope user`. To share it with teammates through `.mcp.json` instead:

```bash
claude mcp add --scope project --transport stdio foxhole -- foxhole mcp
```

| Scope     | Stored in        | Visible to                     |
| --------- | ---------------- | ------------------------------ |
| `user`    | `~/.claude.json` | All your projects              |
| `project` | `.mcp.json`      | This project (commit to share) |
| `local`   | `~/.claude.json` | This project only (not in git) |

The `--` separator before `foxhole mcp` in `claude mcp add` is required; without it, the `mcp` argument is misparsed as a flag. `claude mcp list` shows whether the server was added.

---

## Network rules for MCP audits

Audits started through the MCP server refuse private, link-local and other non-public addresses (10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, multicast, fc00::/7, fe80::/10, NAT64 and 6to4 among them), redirects and Lighthouse's own requests included. Loopback is reachable only at the origins being audited, such as a local dev server or a `build` directory, so an audited page can't call other local services. Set `"allow_private_network": true` in the config to lift that for MCP. The CLI audits whatever you point it at.

---

## CI

`foxhole run` exits 1 when the score drops below `--threshold`.

```yaml
- name: Install foxhole
  run: |
    npm install -g @ku5ic/foxhole
    npx playwright install chromium
    npx playwright install-deps chromium

- name: Allow Chromium's sandbox
  run: sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0

- name: Audit
  run: foxhole run --url ${{ env.STAGING_URL }} --threshold 80 --output json --out audit.json

- name: Upload audit report
  uses: actions/upload-artifact@v4
  if: always()
  with:
    name: foxhole-report
    path: audit.json
```

| Exit code | Meaning                                               |
| --------- | ----------------------------------------------------- |
| `0`       | Score at or above the threshold, or no threshold set  |
| `1`       | Audit completed, score below threshold                |
| `2`       | Runtime error, config error, or a page failed to load |

To gate on regressions between runs, store the JSON report and compare the next one against it:

```bash
foxhole compare ./previous-audit.json ./audit.json --threshold 0
```

Inside GitHub Actions (`GITHUB_ACTIONS=true`), `foxhole run` also writes an annotation per fix and per errored check to stderr, and appends the score, categories and fixes to the job summary. Stdout still carries only the report.

| Format           | Use                                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `--output sarif` | SARIF 2.1.0 for tools that read static analysis results. Each finding's location is its page URL, not a file in the repository.          |
| `--output junit` | JUnit XML for test report viewers: one test suite per page, one test case per check, failed by findings, errored when the check errored. |

Running with `--output json` produces a structured `AuditReport` whose schema is documented in [spec/schemas.md](spec/schemas.md).

---

## SPA support

For single-page applications, pass the routes you want audited as a comma-separated list. Foxhole opens each route in a real Chromium instance, waits for the page to fully render, and audits the live DOM.

```bash
foxhole run --urls https://example.com/login,https://example.com/dashboard,https://example.com/settings
```

Combined with `--build`, you can audit a local SPA build against specific routes without a live server:

```bash
foxhole run --build ./dist --urls /login,/dashboard,/settings
```

---

## Known limitations

- `Finding.source` needs a dev build. Foxhole reads it from the element metadata Svelte 5, React 18 and Vue 3 dev builds attach, on a page served from loopback (`--build` or a local dev server), and keeps it only for a source file inside the working directory. Production builds, React 19 and Angular give `source: null`.
- A large chunk's module breakdown needs a source map on the audited origin, named by header, comment or `data:` URL, served with a `Content-Length` of at most 5 MB. Foxhole asks for it uncompressed and skips it if the server compresses it anyway.
- `--build` serves static files only, with no server-side rendering and no proxy for backend API requests. Audit pages that need either against a running environment.
- Lighthouse scores vary from run to run. Use `--perf-runs` to report the median of several runs, and `foxhole compare` to follow the trend.
