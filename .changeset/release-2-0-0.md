---
"@ku5ic/foxhole": major
---

Breaking:

- Requires Node 24 or later.
- Chromium runs sandboxed. Running as root in a container, pass `--no-sandbox` or set `FOXHOLE_NO_SANDBOX=1`. On Ubuntu 23.10 and later, GitHub's runners included, allow the sandbox with `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.
- Finding IDs hash the page path and query, not the origin, so `--build` runs on different ports match. Reports from 1.x do not compare with 2.x reports.
- `foxhole run` exits 2, after writing the report, when any page or requested check errored.
- Usage errors, such as an unknown flag or command or a flag missing its value, exit 2 instead of 1.
- MCP: `urls` and `checks` are arrays, tools return structured content and `isError` on failure, and follow-up tools take a `report_id` or `report_path` instead of report JSON.
- Each page's `categories` in a report has five entries, with `agentic` skipped unless requested.
- MCP: the `config` input may name only the `foxhole.config.json` in the server's working directory.
- Lighthouse 13 savings audits (unused JavaScript, render-blocking resources and the like) are now findings, so performance scores can drop. One that would save nothing on a page whose metrics already pass is minor.

Added:

- `--perf-runs` reports the median of several Lighthouse runs.
- `--output sarif` and `--output junit`, plus GitHub Actions annotations and a job summary.
- `run --baseline` and `compare --fail-on-new`.
- `--header` and `--storage-state` for pages behind a login.
- `--wait-for`, `--wait-timeout` and config page actions.
- `--sitemap` and `--max-urls`.
- MCP audits refuse private and link-local addresses, and loopback ports other than the audited origins, unless the config sets `allow_private_network`.
- Fixes now carry a recommendation, and the catalog covers every axe-core rule enabled by default.
- Findings link their rule's docs, axe findings carry the engine's per-element failure summary as `detail`, and Lighthouse findings name the files, elements or checks that failed.
- On a `--build` run or a local dev server, axe and semantic findings point at their source line, with a snippet, read from Svelte 5, React 18 and Vue 3 dev builds.
- A large JavaScript chunk's finding lists its five biggest original modules from its same-origin source map.
- `--source-maps auto|on|off` and the `source_maps` config field.
- `--checks agentic`, off by default, reports Lighthouse's agentic browsing audits: `llms.txt`, the agent manifest, WebMCP forms and the accessibility tree.
