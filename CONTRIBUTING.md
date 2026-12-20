# Contributing to foxhole

## Setup

Foxhole needs Node.js 24 or later and uses pnpm.

```bash
pnpm install
npx playwright install chromium
git config core.hooksPath .githooks
```

The last line turns on the repository's git hooks. Pre-commit lints and formats the staged files and re-stages them. Pre-push runs `pnpm run check` and `pnpm run test:coverage`.

## Checks

| Command                     | What it runs                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| `pnpm run check`            | ESLint, Prettier, the typecheck, knip (dead code), jscpd (duplication) and dependency-cruiser |
| `pnpm run test`             | The unit suite                                                                                |
| `pnpm run test:coverage`    | The unit suite against the coverage floors                                                    |
| `pnpm run test:integration` | Builds the CLI and runs the real-browser suite against it                                     |
| `pnpm run dev`              | The CLI from source, restarted on each change                                                 |

## Architecture

The source is layered, and `pnpm run deps` fails a change that crosses a layer the wrong way:

- `src/runner/` runs the engines. axe-core and Lighthouse are imported only there, and Playwright is launched only in `src/runner/browser.ts`.
- `src/audit/` scores, ranks and summarizes findings. `src/report/` renders a report and imports only `src/types/`.
- `src/cli/` and `src/mcp/` are entry points. They call `src/audit/`, never `src/runner/`.
- `src/types/index.ts` is derived from the Zod schemas in `src/types/schema.ts`. Change the schema, and the types follow.

The report's data contract is [docs/spec/schemas.md](docs/spec/schemas.md). A change to it is a breaking change.

## Releases

- Each user-facing change gets a changeset (`pnpm changeset`), which `pnpm run version` turns into the version bump and changelog.
- Each release records its decisions in one ADR in [docs/adr/](docs/adr/), written with `adr new` at the end of the release.
