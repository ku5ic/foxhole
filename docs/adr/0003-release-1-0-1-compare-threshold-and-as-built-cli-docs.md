# 3. Release 1.0.1: compare --threshold and as-built CLI docs

Date: 2026-06-01

## Status

Accepted

## Context

This record replaces ADR-012 of the former `docs/decisions/`, and its sources are that record's.

A doc-drift audit of the whole project found four places where `docs/spec/product.md` described a CLI surface the code did not implement:

1. `foxhole compare`: the spec documented `--output`, `--out`, and `--threshold`. The command registered no options and always wrote JSON to stdout.
2. `foxhole report`: the spec documented an `--out` flag. The command implemented `--output <format>` (json or markdown) and wrote only to stdout.
3. `foxhole init`: the spec documented `--force` to overwrite an existing config without prompting. The command always prompted with a y/N question.
4. The spec's `foxhole.config.json` example included a `quiet` field. The config Zod schema has no `quiet` field and uses `.strict()`, so a config containing `quiet` throws a `ConfigError`.

Section 18 of `docs/spec/product.md` requires an ADR for changes to section 5 (CLI surface).

## Decision

### compare --threshold

We implement `--threshold <n>` on `foxhole compare`. After writing the JSON diff to stdout, the command exits 1 when `diff.score_delta < threshold`. `score_delta` is `after.score - before.score`, already computed by `diffReports` and present on `RunDiff`.

It follows the `run.ts` exit-code pattern: `handleCompare` returns a `Promise<number>` (0 or 1), and the action wrapper calls `process.exit(code)` on success and `process.exit(2)` on any `FoxholeError`. A NaN threshold throws `ConfigError`, as in `run.ts`. `handleCompare` is exported for direct testing; the action is the single exit site.

`--output` and `--out` on compare are not built; a shell redirect does the same (`foxhole compare a.json b.json > diff.json`).

### report --out, documented as built

`foxhole report` keeps `--output <format>` (json or markdown, default markdown) and writes to stdout. The spec documents that file output is a shell redirect.

### init --force, documented as built

`foxhole init` prompts when the config file exists. The spec documents the interactive behavior; no known workflow is blocked by its absence.

### config quiet field, documented as built

`--quiet` suppresses progress output to stderr. It is a per-run flag, so it stays CLI-only. The spec's config example omits it.

- Rejected: building all four to match the spec, because report `--out`, init `--force`, and config `quiet` have low value against their build and test cost.
- Rejected: documenting everything and building nothing, because teams cannot gate CI on score regressions without `compare --threshold`, and the spec commits to it.

## Consequences

- `src/cli/commands/compare.ts` gains `--threshold`, a `handleCompare` export, and an explicit `process.exit(code)` in the action.
- `docs/spec/product.md` sections 5.3, 5.4, 5.5, and 6.1 match the implementation.
- `docs/spec/schemas.md` section 1.8 documents the four optional `RunMeta` fields (`run_id`, `project_id`, `commit_sha`, `branch`) that existed in the Zod schema but not in the spec.
