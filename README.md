# foxhole

[![CI](https://github.com/ku5ic/foxhole/actions/workflows/ci.yml/badge.svg)](https://github.com/ku5ic/foxhole/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40ku5ic%2Ffoxhole.svg)](https://www.npmjs.com/package/@ku5ic/foxhole)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Dig into your frontend. Find what is hiding.**

Foxhole audits a website for accessibility, performance, semantic HTML and bundle size in one command, and tells you what to fix first. It runs in your terminal, gates your CI, and answers your AI agent through an MCP server.

---

## Why it exists

A frontend audit is usually split across tools that don't talk to each other. Lighthouse gives a performance score. axe-core gives a list of rule ids that each need a lookup. Neither ranks a missing label against a slow script, and neither says which problem to fix first. A red build tells you something is wrong, not where to start.

Performance gates also miss whole classes of problems. On [the example page](docs/example-report.md), Lighthouse scores performance 100 while 9 of the 12 findings are accessibility problems a performance run never checks.

Foxhole replaces those separate signals with one report that scores each area and ranks every finding by severity and effort.

---

## What you get

| You get                        | Because foxhole                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| One report instead of four     | Runs Lighthouse, axe-core, its own semantic checker and a bundle analysis in one pass, with a score per area and overall       |
| A first fix, not a pile        | Gives every finding a severity and an effort, and ranks the fixes across every area                                            |
| Findings you can act on        | Words each rule as a title and a recommendation, instead of a bare rule id                                                     |
| What axe-core misses           | Checks for multiple h1 elements, fake buttons with no keyboard access, and interactive elements with no text                   |
| A gate you can adopt today     | Accepts the findings a site already has with `--baseline`, so CI fails only on new ones                                        |
| Runs you can compare           | Gives each finding an ID that stays the same across runs, so `foxhole compare` shows what regressed and what improved          |
| CI output your tools read      | Exits non-zero below a threshold and writes SARIF, JUnit XML and GitHub Actions annotations                                    |
| An audit your AI agent can run | Serves six MCP tools, caps what they return to fit an agent's context, and refuses private network addresses by default        |
| A check for AI agents          | Runs Lighthouse's agentic browsing audits on request, with `--checks agentic`: `llms.txt`, the agent manifest and WebMCP forms |
| Coverage of what you ship      | Audits live URLs, SPA routes, sitemaps and local static builds, with no build stats file                                       |

---

## Try it

```bash
npm install -g @ku5ic/foxhole
npx playwright install chromium
foxhole run --url https://example.com
```

Requires Node.js 24 or later. On Linux, also run `npx playwright install-deps chromium`.

See [a full example report](docs/example-report.md) for what that prints.

---

## Learn more

- [Usage reference](docs/usage.md): commands, flags, config, CI setup and MCP setup
- [Example report](docs/example-report.md): a full report from a real run
- [Report schema](docs/spec/schemas.md): the JSON `AuditReport` shape
- [Contributing](CONTRIBUTING.md): setup, checks and architecture
- [Decisions](docs/adr/): one architecture decision record per release

---

## License

MIT
