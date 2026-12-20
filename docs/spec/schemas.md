# Foxhole schemas spec

Version: 2.0.0
Status: Accepted
Owner: Sinisa
Last updated: 2026-12-20
Depends on: docs/spec/product.md, docs/spec/architecture.md

This document is the canonical data contract for Foxhole v1. Every TypeScript interface, every JSON shape, every wire format used between modules is defined here. The product spec describes what Foxhole does. The architecture spec describes how it is built. This document describes the data that flows between the modules.

The shapes defined here are the public API surface for JSON output and MCP responses. Breaking changes to anything in this document increment the `version` field on `AuditReport`.

## 1. Type definitions

### 1.1 Primitives

```typescript
export type CheckCategory = "perf" | "a11y" | "semantic" | "bundle" | "agentic"; // "agentic" added in 2.0
export type Severity = "critical" | "major" | "minor";
export type Effort = "low" | "medium" | "high";
export type CategoryStatus = "ok" | "errored" | "skipped";
export type InputMode = "url" | "urls" | "build" | "sitemap"; // "sitemap" added in 2.0
```

These are the only enum-like types in the system. Every other discriminated value is a string drawn from one of these unions.

Severity has three levels, not five or seven. The temptation to add `info` or `warning` is rejected: every finding is either fix-now (`critical`), fix-soon (`major`), or fix-when-convenient (`minor`). Anything below minor does not belong in the report.

Effort has three levels matching severity. `low` is "minutes", `medium` is "an afternoon", `high` is "a sprint or more". These are author-judged values from the findings catalog, not computed.

### 1.2 SourceLocation

Where a finding's element lives in the project's source (`docs/spec/product.md` section 10). Foxhole sets it on axe and semantic findings from a framework dev build's element metadata, on a page served from loopback.

```typescript
export interface SourceLocation {
  file: string; // absolute path of a file on disk inside the working directory
  line: number; // 1-indexed
  column: number; // 1-indexed, also when the source map or framework reports 0-indexed columns
  snippet: string | null; // the offending line of source, with at most 1 line of context above and below, joined with newlines. null if the file could not be read.
}
```

`file` is always absolute. The renderers show it relative to the working directory; the schema does not assume one. A location is kept only when its file exists on disk inside the working directory, after symlinks resolve; anything foxhole cannot verify is `null`, never a guess.

Foxhole drops a location whose file it cannot read, since it cannot then check the line, so every location it writes has a snippet. Each snippet line is capped at 200 characters. `null` stays valid for reports other writers produce.

### 1.3 Finding

```typescript
export interface Finding {
  id: string; // see section 2 for ID generation
  category: CheckCategory;
  severity: Severity;
  effort: Effort;
  rule_id: string; // catalog rule id, e.g. "a11y/color-contrast"
  title: string; // from catalog
  description: string; // from catalog, or built by the runner for a rule the catalog lacks
  recommendation: string; // from catalog, hand-authored
  selector: string | null; // CSS selector for DOM-based findings, null for network-based
  wcag: string | null; // e.g. "1.4.3" for color contrast, null if not applicable
  impact: string | null; // short impact statement from vendor (axe especially), null if absent
  source: SourceLocation | null; // where the element is in the source; null when foxhole cannot verify one
  kind: "framework" | "application" | null; // bundle only: JS chunk origin; null for all other findings
  url: string; // canonical URL of the page on which this finding was raised
  accepted: boolean; // true when the run's --baseline report has this finding; left out of every score
  docs_url: string | null; // the rule's documentation page, from the engine; null when it has none
  detail: string | null; // what the engine says is wrong with this instance; null when it says nothing
}
```

Seven additions over the product spec's draft schema:

1. `rule_id` is now explicit. The architecture spec requires it for catalog lookup; making it part of the schema makes it queryable from consumers.
2. `source` points at the element's line in the source, verified as section 1.2 describes.
3. `id` is now defined as a stable hash, specified in section 2.
4. `kind` classifies `bundle/large-javascript-chunk` findings as `"framework"` or `"application"` based on the chunk URL. All other findings carry `null`. The total-JS finding (`bundle/total-js-size`) also carries `null` because the total spans both origins. Populated by the bundle runner; all other runners set it to `null`.
5. `accepted` (2.0) is true when `foxhole run --baseline <report>` found the same `id` on the same page path and query in that report. An accepted finding is still reported and counted in `CategorySummary` counts, but no page, category or report score includes it, so a threshold gates only findings the baseline lacks. A report written before 2.0 has no `accepted` field; it reads as `false`.
6. `docs_url` (2.0) links to the rule's documentation. Foxhole builds axe's link from the installed axe-core version and the rule id, and takes Lighthouse's from the audit's own description; semantic and bundle rules have none. A report written before 2.0 has none; it reads as `null`.
7. `detail` (2.0) is what the engine reports about this one instance, such as axe's failure summary for the element, for a Lighthouse audit up to five resources, elements or failed checks from its details, or for a large JavaScript chunk the five original modules its source map says produced the most bytes. It comes from the audited page, so it is page-controlled text, and it is not part of the finding `id`. A report written before 2.0 has none; it reads as `null`.

### 1.4 Fix

```typescript
export interface Fix {
  rank: number; // 1-based, computed
  finding_ids: string[]; // ids of findings this fix resolves
  rule_id: string; // the catalog rule id all member findings share
  title: string; // from catalog
  description: string; // count and severity of the member findings
  recommendation: string; // from catalog: what to do
  effort: Effort; // highest effort across member findings
  severity: Severity; // worst severity across member findings
  category: CheckCategory;
  pages_affected: string[]; // unique URLs from member findings
  docs_url: string | null; // the first member finding's docs_url
}
```

Four changes from the product spec draft:

1. `rule_id` is added for the same reason as on `Finding`.
2. `pages_affected` is the denormalized view promised by the architecture spec. It is the union of `url` values from all `finding_ids`. Required for the top-fixes table in the markdown report.
3. `recommendation` (2.0) carries the catalog's recommendation, so the fix list says what to do without a lookup per finding. A report written before 2.0 has no `recommendation` on its fixes; it reads as an empty string.
4. `docs_url` (2.0) is the rule's documentation link, copied from the first member finding. A report written before 2.0 has none; it reads as `null`.

Fixes are ranked by severity (critical first), then effort (low first, so cheap fixes surface within a severity), then the number of findings resolved, then `rule_id`.

A `Fix` represents a single rule that fires on one or more pages. Two findings of the same rule on different pages collapse into one fix. Two findings of different rules with similar root causes (e.g. low contrast on two different selectors) are separate fixes.

### 1.5 CategorySummary

```typescript
export interface CategorySummary {
  category: CheckCategory;
  status: CategoryStatus;
  error: { message: string } | null;
  score: number; // 0-100, integer. 0 if status is errored or skipped.
  findings_count: number; // 0 if status is errored or skipped.
  critical_count: number;
  major_count: number;
  minor_count: number;
}
```

Two changes from the product spec draft:

1. `status` and `error` are added per the architecture spec. This is the partial-failure semantics surfacing in the schema.
2. `error` is `null`, not `undefined`, when status is `ok`, or `skipped` for a check that was not requested. JSON does not represent `undefined`; using explicit `null` makes the wire format consistent. A requested check skipped on one page (2.0: `perf` or `agentic` on a page with config actions) has status `skipped` and the reason in `error.message`.

When status is `errored`, all numeric fields are 0 and the report consumer is expected to treat the category as having no data, not as having a perfect score.

### 1.6 PerformanceMetrics

```typescript
export interface PerformanceMetrics {
  lcp: number | null; // milliseconds
  fid: number | null; // milliseconds, null when not measurable (lab data)
  cls: number | null; // unitless, accumulated layout shift score
  fcp: number | null; // milliseconds
  ttfb: number | null; // milliseconds
  tbt: number | null; // milliseconds
  performance_score: number | null; // 0-100 from Lighthouse, null if perf check did not run
  accessibility_score: number | null; // 0-100 from Lighthouse a11y, separate from Foxhole a11y score
  bundle_size: number | null; // total JS bytes, decoded, null if bundle check did not run
  framework_bundle_size: number | null; // framework-classified JS bytes; null if none classified or bundle check did not run
}
```

Every field is nullable because every field can be missing for a legitimate reason (the corresponding check did not run, the metric is unavailable in lab conditions, or the runner errored).

`accessibility_score` is Lighthouse's own a11y score, captured as a metric for completeness. It is not the score Foxhole computes for the `a11y` category, which is derived from finding severity and count via `audit/score.ts`. Consumers comparing the two scores should expect divergence; the rendering layer surfaces both.

`bundle_size` is total JS bytes, decoded (the response body length; `Content-Length` only for an uncompressed response). `framework_bundle_size` is the subset classified as framework (by URL pattern or content signature). Application bytes are derived as `bundle_size - framework_bundle_size` where both are non-null. Compressed transfer sizes are not reported. If a future version adds them, they go on a new structured `BundleBreakdown` object, not as additional top-level fields.

### 1.7 PageResult

```typescript
export interface PageResult {
  url: string;
  status: "ok" | "errored"; // page-level status, not category-level
  error: { message: string } | null;
  score: number; // 0-100, severity-weighted exponential decay over all page findings. 0 if errored.
  categories: CategorySummary[]; // one entry per category, 5 in all, even if some are skipped
  findings: Finding[]; // empty array if status is errored
  metrics: PerformanceMetrics; // all-null if status is errored
  audited_at: string; // ISO 8601 timestamp
  duration_ms: number; // wall-clock time spent on this page
}
```

Three changes from the product spec draft:

1. `status` and `error` at the page level, mirroring CategorySummary. Required when navigation itself fails.
2. `duration_ms` is added. Useful for performance budget verification and for users debugging slow audits. Cheap to capture.
3. `categories` has one entry per `CheckCategory`, 5 since 2.0 and 4 before it, with skipped categories present as `status: "skipped"` entries. This makes consumer code simpler: "find the perf category" never returns undefined.

### 1.8 RunMeta

```typescript
export interface RunMeta {
  foxhole_version: string;
  node_version: string;
  platform: string; // process.platform + arch, e.g. "darwin-arm64"
  audited_at: string; // ISO 8601 timestamp of when the run started
  input_mode: InputMode;
  checks_run: CheckCategory[]; // categories requested for the run
  page_count: number;
  duration_ms: number; // total wall-clock for the entire run
  threshold: number | null;
  passed: boolean; // true if every page and requested check succeeded and score met threshold
  concurrency: number; // value used for this run
  perf_runs: number; // value used for this run
  perf_profile: "desktop" | "mobile" | "none";
  source_maps: "auto" | "on" | "off";
  exclude_framework?: boolean; // optional, defaults to false; true when --exclude-framework was active
  run_id?: string | null; // optional; populated by the hosted layer, null or absent in the free CLI
  project_id?: string | null; // optional; hosted-layer project identifier
  commit_sha?: string | null; // optional; VCS commit associated with this run
  branch?: string | null; // optional; VCS branch associated with this run
  dependencies: {
    axe_core: string; // version of axe-core used
    lighthouse: string; // version of lighthouse used
    playwright: string; // version of playwright used
  };
}
```

Two changes from the product spec draft:

1. `crawl_depth` removed. Crawling is deferred to v2; the field has no meaning in v1.
2. `concurrency`, `perf_runs`, `perf_profile`, `source_maps`, and `dependencies` added. The architecture spec's accuracy concerns require capturing the run configuration in the report so two reports can be meaningfully compared. A perf score from a `none` profile is not comparable to one from a `mobile` profile, and the report must show that. `perf_profile` carries the Lighthouse throttling preset used for the run: `desktop` (simulated dense-4G, desktop form factor), `mobile` (simulated slow-4G, 4x CPU, mobile form factor), or `none` (observed conditions, no simulation).

`dependencies` is the audit trail for "did this finding regress because the code regressed, or because axe got smarter". Without it, run comparison across time becomes unreliable.

`exclude_framework` records whether framework findings were excluded from score computation during this run. A score of 85 with `exclude_framework: true` is not directly comparable to a score of 85 with `exclude_framework: false`; consumers comparing two reports should check this field before treating the scores as equivalent.

### 1.9 AuditReport

```typescript
export interface AuditReport {
  version: 1; // schema version, increments on breaking change
  summary: string; // deterministic, generated by audit/summarize.ts
  score: number; // 0-100, weighted average of page scores
  pages: PageResult[];
  prioritized_fixes: Fix[];
  meta: RunMeta;
}
```

Unchanged from the product spec draft. The top-level shape is intentionally minimal: a version, a summary, a score, the pages, the fixes, the metadata.

The `score` field is the headline number: the mean of the ok pages' scores, weighted equally (0 when every page errored). Future versions may introduce category weighting; v1 keeps it simple.

### 1.10 RunDiff

```typescript
export interface RunDiff {
  before_meta: Pick<RunMeta, "foxhole_version" | "audited_at" | "perf_profile" | "dependencies">;
  after_meta: Pick<RunMeta, "foxhole_version" | "audited_at" | "perf_profile" | "dependencies">;
  comparable: boolean; // false if the two runs cannot be meaningfully compared
  comparability_notes: string[]; // empty when comparable, populated with reasons when not
  score_delta: number; // after.score - before.score
  passed: boolean; // the after report's own meta.passed
  regressions: Finding[]; // findings present in after, absent in before
  improvements: Finding[]; // findings present in before, absent in after
  unchanged: Finding[]; // findings present in both
  metrics_delta: Partial<PerformanceMetrics>; // first page's per-metric delta, null entries omitted
  summary: string; // deterministic, generated by audit/diff.ts
}
```

Four changes from the product spec draft:

1. `before_meta` and `after_meta` are added. The diff needs to surface what configurations were compared.
2. `comparable` and `comparability_notes` are added. The diff is not comparable when the two runs differ in perf profile, checks run, framework exclusion, input mode, or the set of audited pages (compared by path and query, so `--build` runs on different ports match), or when foxhole's or an engine's major version changed. Finding IDs changed in foxhole 2.0, so a 1.x report never compares with a 2.x one. The flag lets consumers decide what to do; the notes explain why. Findings on a page or category that errored or was skipped in either run count as neither regressions nor improvements.
3. `audited_at` is referenced here via `Pick` and defined in section 1.8.
4. `metrics_delta` is `Partial<PerformanceMetrics>` from the first page of each report. A metric appears when both runs measured it, with a delta of 0 when it did not change; a metric null in either run is omitted.

## 2. Finding ID generation

The architecture spec requires stable hashes for `Finding.id`. This section specifies the exact algorithm.

### 2.1 Requirements

The ID must:

1. Be stable across runs of the same finding on the same page. Otherwise `compare_runs` cannot detect that a finding persists.
2. Be insensitive to incidental DOM changes (sibling reordering, surrounding markup edits). Otherwise innocent layout changes fire false regressions.
3. Be sensitive to substantive changes (the rule firing on a different element, the underlying issue moving to a new section). Otherwise meaningful changes look like the same persisting issue.
4. Be globally unique within a single `AuditReport`. The architecture spec asks whether scope is per-page or per-report; the answer is per-report. This makes `Fix.finding_ids` straightforward to use, and matches how consumers will query.

### 2.2 Algorithm

```
finding_id = sha256(
  page_path || "\0" ||
  rule_id || "\0" ||
  semantic_path || "\0" ||
  text_fingerprint
).slice(0, 16)
```

Where:

- `page_path` is the path and query of the page's URL (the `url` field of `PageResult`), without the origin, so a `--build` run on a new port, or the same site on another host, keeps its IDs
- `rule_id` is the catalog rule id (e.g. `"a11y/color-contrast"`)
- `semantic_path` names the offending element, or the resource for bundle findings. See 2.3.
- `text_fingerprint` is `<rule>: <detail>`, in full. See 2.4.
- `\0` is a NUL byte separator. Prevents fingerprint collisions where field boundaries are ambiguous.

The hash is truncated to 16 hex characters (64 bits). Collision probability within a single page is negligible.

**Scope:** IDs are globally unique within a single `AuditReport`. Two findings can hash alike: the same rule on two identical elements of one page, or on the same path of two origins. Each repeat, in report order (pages in input order, findings in runner order), gets `sha256(finding_id || "\0" || n).slice(0, 16)`, where `n` is its occurrence index; the first occurrence keeps its ID. `Fix.finding_ids` is a flat list of unambiguous references, and `Fix.pages_affected` provides the corresponding URLs for context.

### 2.3 Semantic path

`buildSemanticPath` in `src/runner/finding-id.ts` takes the element's HTML (axe's node HTML, or the first 500 characters of `outerHTML` for semantic findings), reads its opening tag only, and returns the first of:

- `tag#id` when the element has an `id` (`button#checkout`)
- `tag:label` when it has an `aria-label` (`nav:Main`)
- `tag[role=x]` when it has a `role` (`div[role=button]`)
- the bare tag name otherwise

A descendant's attributes never count, so a wrapper without an id of its own gets its bare tag name (2.0.0).

Ancestors are not walked. Findings with no element (page-level axe rules, perf audits, size totals) have an empty path; per-resource bundle findings use the sanitized resource URL.

### 2.4 Text fingerprint

`<rule>: <detail>`, where the detail is:

- For a11y: axe's raw target selector for the node
- For semantic: the issue's detail text (`Heading level skipped from h2 to h4`)
- For perf: the audit's display value for binary audits, its title otherwise
- For bundle: the sanitized resource path for a large chunk, so a `--build` run on another port keeps the ID; the resource URL for an insecure resource; empty for totals

The text is not truncated, since two selectors sharing a long prefix would otherwise hash alike. It carries no counts (such as the number of h1 elements), which change between runs without the issue changing.

### 2.5 Stability across builds

An element's id, label or role is more stable than a CSS path, but renaming any of them changes the semantic path and produces a new finding id. For a11y findings the axe selector in the fingerprint also changes when the element's selector does.

A bundle hash change (`main-a8f3.js` to `main-b9c4.js`) changes the text fingerprint for bundle findings. The schema accepts this; bundle findings are inherently per-build, and a regression detector that ignores hash changes would be more confusing than helpful.

For users who want hash-insensitive bundle finding ids, that is a v2 enhancement, not a v1 concern.

## 3. JSON wire format

### 3.1 Encoding

UTF-8. Pretty-printed with 2-space indentation in files and on stdout, `--quiet` or not. Single-line when returned over MCP.

### 3.2 Field ordering

JSON spec does not require ordering, but predictable ordering helps human readers and diff tools. The serializer writes fields in interface declaration order. Consumers must not rely on field order; this is a courtesy, not a contract.

### 3.3 Null vs absent

Optional fields use explicit `null`, not absence. A finding without source resolution has `"source": null`, not a missing key. This means:

- Consumers can rely on every field defined in the schema being present
- Diffs between reports do not see noise from "field added" vs "field changed to null"
- The wire format is self-describing without needing the schema to interpret missing keys

The one exception: `metrics_delta` in `RunDiff` omits null entries (only changed metrics appear). This is documented at the field level.

### 3.4 Numbers

Scores are integers, 0-100 inclusive. Time durations are milliseconds, integer. Bytes are integers. Layout shift (`cls`) is a float because it has no natural unit and Lighthouse reports it as a float.

No NaN, no Infinity. If a metric cannot be measured, the field is null.

## 4. Schema versioning

### 4.1 The version field

`AuditReport.version` is currently `1`. It increments on any breaking change to the wire format.

Breaking changes include:

- Removing or renaming a field
- Changing a field's type
- Changing the meaning of a field
- Removing a value from an enum
- Tightening validation (e.g. making an optional field required)

Non-breaking changes do not increment the version:

- Adding an optional field
- Adding a value to an enum (consumers must handle unknown enum values gracefully; this is documented)
- Loosening validation
- Documentation changes

### 4.2 Migration policy for v1.x

Within v1.x releases, the schema is additive only. Any change that would force a version bump is held until v2.

This is the contract that lets users save reports and compare across Foxhole versions for the lifetime of v1.

### 4.3 Forward compatibility for consumers

Consumers (the markdown renderer, the MCP server, third-party tooling) must:

- Ignore unknown fields silently
- Treat unknown enum values as a recognized fallback (e.g. unknown severity treated as `major`, unknown status treated as `errored`)
- Never crash on schema content they do not recognize

The README does not cover this yet.

## 5. Zod schemas

### 5.1 Source of truth

The TypeScript types in this document are the human-readable form. The runtime source of truth is the Zod schema in `src/types/`. TypeScript types are derived from Zod via `z.infer`, not duplicated.

This guarantees that runtime validation matches compile-time types. A field that exists in the type but not in the schema is impossible.

### 5.2 Where Zod is enforced

- Config file loading: every field validated on parse. Strict mode (no unknown keys).
- MCP tool inputs: every input validated before the tool body runs.
- `compare` and `report` commands: input JSON files validated before processing. A malformed report is rejected with a clear error.

Zod is not used to validate the orchestrator's own output. The orchestrator builds typed objects directly; running them through Zod would be redundant given TypeScript already enforces the shape at compile time.

### 5.3 Strict mode rationale

Unknown keys in config files are a hard error, not a warning. The reasoning: a typo in a config field is silently ignored otherwise, and the user spends an hour wondering why their setting is not applied. Failing fast is friendlier.

For input JSON to `compare` and `report`, the report, page, meta and diff objects are strict; nested finding, fix, category and metrics objects drop unknown keys. A report from a future Foxhole version that adds a top-level, page or meta field fails to parse on an older Foxhole; a new finding field is dropped. This is acceptable: the alternative (silently ignoring fields) breaks the forward compatibility promise above. The error lists each failing field.

This is the one place the architecture spec's forward compatibility rule and the strict mode rule conflict. The resolution: the markdown renderer ignores unknown fields (forward-compatible consumer), but the JSON schema validator is strict (validation surface). Both are correct for their respective contexts.

## 6. Resolutions to open questions from the architecture spec

The three open questions from section 15 of the architecture spec, resolved:

### 6.1 Should `Finding.id` be globally unique within a report, or unique only within a page?

Globally unique within a report. The hash inputs include the page path and query; a repeat on the same path, or on the same path of another origin, gets an occurrence-indexed rehash (section 2.2), so `Fix.finding_ids` is a flat list of unambiguous references.

### 6.2 How are runner errors expressed at the report level when no findings exist for that category?

The category appears in `PageResult.categories` with `status: "errored"`, all counts at 0, and the error message in `error.message`. The category is always present in the array; it is never omitted.

For findings: errored runners contribute nothing to `PageResult.findings`. The error is captured at the category level, not as a synthetic finding. This keeps the findings array clean for downstream consumers.

### 6.3 What is the ID generation strategy?

Specified in section 2 above.

## 7. Type-level relationships

A few relationships worth stating explicitly because they constrain implementation:

1. Every `Finding.id` referenced in `Fix.finding_ids` exists in some `PageResult.findings` array within the same report. It holds by construction, since `prioritizeFindings` builds each fix from the report's own findings; nothing checks it at run time.

2. `Fix.pages_affected` is the unique set of `Finding.url` values across `Fix.finding_ids`. Always derivable from the finding ids; never authored separately.

3. `PageResult.score` is computed from all findings on the page via a severity-weighted exponential decay curve (see ADR 2). The page scores zero only when there are no ok categories. The run-level `AuditReport.score` is the mean of ok-page scores.

4. `RunMeta.passed` is `true` if and only if every page has `status: "ok"`, no requested category has `status: "errored"`, and `AuditReport.score >= threshold` (or no threshold is set). A single errored page or check makes the run not passed, even if everything else scored well, and `foxhole run` then exits 2 after writing the report.

5. `RunMeta.checks_run` is the list requested via `--checks`. A category that errored is still listed; its failure shows in `PageResult.categories` and makes `passed` false.

## 8. Findings catalog format

The catalog is a TypeScript module. Its shape:

```typescript
export interface CatalogEntry {
  rule_id: string; // e.g. "a11y/color-contrast"
  source: "axe" | "lighthouse" | "semantic" | "bundle";
  vendor_rule_id: string | null; // e.g. "color-contrast" for axe, null for Foxhole-native rules
  category: CheckCategory;
  default_severity: Severity;
  default_effort: Effort;
  wcag: string | null;
  title_template: string; // fixed text
  description_template: string;
  recommendation: string; // hand-authored, no placeholders
}

export const catalog: Record<string, CatalogEntry>;
```

`title_template` and `description_template` are used verbatim; no entry has a placeholder and no runner substitutes one. Text that carries a value, such as a size, is built in the runner's code.

`recommendation` is fixed text; it never interpolates. This is the rule that protects voice: a recommendation that interpolates user content can be hijacked into reading like AI prose.

The full catalog content is out of scope for this spec; it lives in its own document (`docs/spec/findings-catalog.md`) and grows phase by phase. This section locks in only the entry shape so the runner can be implemented against a stable interface.

## 9. Examples

### 9.1 A minimal AuditReport

The example shortens `categories` to the a11y entry; a real report has one per category.

```json
{
  "version": 1,
  "summary": "Audited 1 page with an overall score of 78 out of 100. Found 1 issue: 1 critical, 0 major, 0 minor. This build has 1 critical issue that requires immediate attention.",
  "score": 78,
  "pages": [
    {
      "url": "https://example.com/checkout",
      "status": "ok",
      "error": null,
      "score": 78,
      "categories": [
        {
          "category": "a11y",
          "status": "ok",
          "error": null,
          "score": 78,
          "findings_count": 1,
          "critical_count": 1,
          "major_count": 0,
          "minor_count": 0
        }
      ],
      "findings": [
        {
          "id": "a3f9c2e1d4b60f7a",
          "category": "a11y",
          "severity": "critical",
          "effort": "low",
          "rule_id": "a11y/label",
          "title": "Form elements must have labels",
          "description": "A form input has no associated label element.",
          "recommendation": "Add a label element with a for attribute matching the input id, or use aria-label or aria-labelledby.",
          "selector": "input[placeholder='Card number']",
          "wcag": "1.3.1",
          "impact": "Screen reader users cannot identify this input.",
          "source": null,
          "kind": null,
          "url": "https://example.com/checkout",
          "accepted": false
        }
      ],
      "metrics": {
        "lcp": 2800,
        "fid": null,
        "cls": 0.02,
        "fcp": 1400,
        "ttfb": 390,
        "tbt": 340,
        "performance_score": 64,
        "accessibility_score": 88,
        "bundle_size": 521000,
        "framework_bundle_size": null
      },
      "audited_at": "2026-04-29T14:22:11Z",
      "duration_ms": 6200
    }
  ],
  "prioritized_fixes": [
    {
      "rank": 1,
      "finding_ids": ["a3f9c2e1d4b60f7a"],
      "rule_id": "a11y/label",
      "title": "Form elements must have labels",
      "description": "1 critical accessibility finding that should be addressed.",
      "recommendation": "Add a label element with a for attribute matching the input id, or use aria-label or aria-labelledby.",
      "effort": "low",
      "severity": "critical",
      "category": "a11y",
      "pages_affected": ["https://example.com/checkout"]
    }
  ],
  "meta": {
    "foxhole_version": "1.0.0",
    "node_version": "20.11.1",
    "platform": "darwin-arm64",
    "input_mode": "url",
    "checks_run": ["a11y", "perf", "semantic", "bundle"],
    "audited_at": "2026-04-29T14:22:11Z",
    "page_count": 1,
    "duration_ms": 6500,
    "threshold": 80,
    "passed": false,
    "concurrency": 1,
    "perf_runs": 1,
    "perf_profile": "none",
    "source_maps": "auto",
    "exclude_framework": false,
    "dependencies": {
      "axe_core": "4.10.0",
      "lighthouse": "12.2.1",
      "playwright": "1.48.0"
    }
  }
}
```

### 9.2 An errored category

```json
{
  "category": "perf",
  "status": "errored",
  "error": {
    "message": "Lighthouse failed to launch: Chromium executable not found"
  },
  "score": 0,
  "findings_count": 0,
  "critical_count": 0,
  "major_count": 0,
  "minor_count": 0
}
```

The category is present in the array, the status reflects the failure, the error message is human-readable, and downstream code knows to treat this as "no data" rather than "perfect score".

## 10. Open questions

None. The schema is locked for v1.0.0 modulo additive changes per the version policy in section 4.

## 11. Change control

This document is versioned in git alongside the code. Any change here is a schema change. Additive changes (new optional fields, new enum values handled gracefully) require a clear commit message and a CHANGELOG entry. Breaking changes require an ADR, a version bump on `AuditReport.version`, and a migration note in the README.
