# Findings catalog authoring guide

The findings catalog (`src/catalog/`) is a static registry that maps rule IDs to human-facing metadata: titles, severities, effort estimates, WCAG references, and recommendations. Runners look up catalog entries to produce consistent `Finding` objects without duplicating metadata across the codebase.

Read this document before adding a new catalog entry, a new runner check, or modifying an existing rule.

---

## What the catalog is and is not

The catalog is a **static registry**, not a rules engine. It does not execute checks. Runners (axe, Lighthouse, semantic, bundle) execute the check logic and then look up the catalog to annotate their raw results.

The catalog is not the source of truth for which checks run. That is controlled by `--checks` flags and runner logic. The catalog only governs presentation: what the finding says, how severe it is, and how hard it is to fix.

---

## File layout

```
src/catalog/
  entry.ts       The CatalogEntry interface, a leaf every catalog file imports
  index.ts       Merges sub-catalogs into the catalog map
  axe.ts         Entries for axe-core rule IDs
  lighthouse.ts  Entries for Lighthouse audit IDs
  semantic.ts    Entries for semantic HTML checks
  bundle.ts      Entries for bundle analysis rules
```

Each sub-catalog exports a `Record<string, CatalogEntry>` with the sub-catalog's scope of rule IDs. `index.ts` spreads them into a single merged map.

---

## The CatalogEntry interface

```typescript
type CatalogSource = "axe" | "lighthouse" | "semantic" | "bundle";

interface CatalogEntry<TSource extends CatalogSource = CatalogSource> {
  rule_id: string;
  source: TSource;
  vendor_rule_id: string | null;
  category: CheckCategory;
  default_severity: Severity;
  default_effort: Effort;
  wcag: string | null;
  title_template: string;
  description_template: string;
  recommendation: string;
}
```

### Fields

**`rule_id`**

The stable identifier for this rule. Format: `{category}/{slug}`. Examples:

- `a11y/image-alt`
- `perf/render-blocking-insight`
- `semantic/missing-h1`
- `bundle/total-js-size`

Must match the `rule_id` field used by the runner that produces this finding. The catalog map is keyed by `rule_id`.

**`source`**

Which runner produces the finding: `"axe"`, `"lighthouse"`, `"semantic"`, or `"bundle"`. Set to the sub-catalog's scope literal; the catalog test checks it matches the category namespace. Framework and application findings are told apart by `Finding.kind`, not by this field.

**`vendor_rule_id`**

The upstream rule identifier as the vendor names it (e.g. the axe-core rule ID `"color-contrast"`, the Lighthouse audit ID `"render-blocking-insight"`). Set to `null` for custom checks (semantic, bundle) that have no upstream vendor rule. Used for linking to vendor documentation.

**`category`**

The `CheckCategory` this finding belongs to: `"a11y"`, `"perf"`, `"semantic"`, `"bundle"`, or `"agentic"`. Lighthouse entries are `"perf"` or `"agentic"`. Drives score grouping and report section placement.

**`title_template`**

Short sentence, sentence case, no trailing period, under 80 characters. This becomes `Finding.title` and `Fix.title`.

Good: `"Images must have alternative text"`
Bad: `"Images must have alternative text (WCAG 1.1.1)."` (WCAG jargon in title, trailing period)

**`default_severity`**

One of: `"critical"`, `"major"`, `"minor"`.

When in doubt: a user-facing defect that blocks assistive technology is critical; a structural problem that degrades experience is major; a polish or warning-level issue is minor.

A rule with no catalog entry takes its severity from the engine. axe-core impact (`src/runner/axe.ts`):

| axe-core impact | Foxhole severity |
| --------------- | ---------------- |
| `critical`      | `critical`       |
| `serious`       | `critical`       |
| `moderate`      | `major`          |
| `minor`         | `minor`          |
| undefined/other | `major`          |

Lighthouse audits, for `binary`, `numeric` and `metricSavings` audits only (`src/runner/lighthouse.ts`). The score decides whether an audit is a finding: `binary` and `numeric` pass at 0.9, `metricSavings` (scored 0, 0.5 or 1) only at 1. A catalogued audit takes the catalog's severity. An audit the catalog lacks takes its severity from its weight in the performance score, and its recommendation links the docs URL from Lighthouse's own description:

| Weight in the performance category          | Foxhole severity |
| ------------------------------------------- | ---------------- |
| 25 or more (LCP, CLS, TBT in Lighthouse 13) | `critical`       |
| above 0 (FCP, Speed Index)                  | `major`          |
| 0 (insights, diagnostics, hidden audits)    | `minor`          |

A catalogued audit drops to `minor` when Lighthouse estimates 0 savings for every metric it names and each of those metrics scores 0.9 or more. The metric check is there because Lighthouse, without simulated throttling, estimates 0 even for megabytes of unused JavaScript. TBT stands in for INP, which a lab run does not measure.

**`default_effort`**

One of: `"low"`, `"medium"`, `"high"`.

Effort is implementation complexity, not time. When in doubt, err toward higher effort. Underestimating breaks trust.

| Finding type                                        | Effort |
| --------------------------------------------------- | ------ |
| Missing alt text, missing labels, missing landmarks | low    |
| Color contrast, focus indicators, heading order     | low    |
| Render-blocking resources, unused CSS               | medium |
| LCP image optimization, font loading strategy       | medium |
| Core Web Vitals requiring architectural changes     | high   |
| Bundle splitting, lazy loading strategy             | high   |
| Semantic restructuring of large page sections       | high   |

**`wcag`**

Short clause format: `"1.1.1"`, `"2.4.7"`. Set to `null` for non-a11y rules.

Map from axe-core rule IDs to WCAG clauses using the axe-core tags array. The tag format is `wcag{level}{clause}`, e.g. `wcag2aa`, `wcag111`. Only populate WCAG for `a11y` category entries.

**`description_template`**

One sentence explaining what the problem is. Rendered in the detail section of the finding. Complements `title_template` (which names the rule) with context about why it matters. Starts with a noun phrase or subject. Entries taken from axe-core's own rule text keep its "Ensure ..." wording.

Good: `"Images without alt text are invisible to screen reader users."`
Bad: `"This is a WCAG violation."` (too generic, no context)

**`recommendation`**

What to do about the finding. One to three sentences. Starts with a verb. Plain language, no jargon.

Good: `"Add descriptive alt text to each image. Use empty alt=\"\" for purely decorative images."`
Bad: `"The image element must include a non-empty alt attribute per WCAG Success Criterion 1.1.1."`

---

## Fallback behavior (ADR 2)

Runners read each finding's rule from `catalog[ruleId]` (`src/catalog/index.ts`) before building the `Finding`. When the entry is missing, the runner builds title, description, recommendation, severity and effort from vendor data: axe-core's impact and help text, or for Lighthouse the audit's weight in the performance category and a link to its docs. With `FOXHOLE_DEBUG=1`, `runChecks` in `src/runner/index.ts` writes one line to stderr per rule a check found that the catalog lacks:

```
[foxhole:debug] catalog gap: ruleId=a11y/unknown-rule
```

A rule id or semantic check name that is empty, longer than 64 characters, or has characters other than a-z, 0-9 and hyphens comes from a page that rewrote the engine's results. It becomes `a11y/unknown-rule` or `semantic/unknown-check`, with a title that calls the id unreadable.

Every axe-core rule enabled by default has an entry, and the catalog test enforces it, so an axe gap is a bug. A Lighthouse performance audit without an entry still becomes a finding, with the fallback text and weight-based severity `describeAudit` in `src/runner/lighthouse.ts` builds.

---

## Adding a new catalog entry

1. Identify which sub-catalog owns the rule: `axe.ts`, `lighthouse.ts`, `semantic.ts`, or `bundle.ts`.
2. Verify the `rule_id` matches exactly what the runner uses. Check the runner source before writing the entry.
3. Write the entry following the field rules above.
4. Add a test in the corresponding runner test file that asserts the `title` field matches the `title_template`. The runner tests already do this for existing rules - see `tests/runner/bundle.test.ts` for examples.
5. Run `pnpm run typecheck` and `pnpm run lint`. The spread in `catalog/index.ts` verifies structural compatibility at compile time.

`tests/catalog/index.test.ts` checks the catalog itself: entry structure and keys, title length, that every `perf` entry from Lighthouse names an audit the installed Lighthouse scores under performance, that the `agentic` entries cover every agentic browsing audit that can fail, and that every axe-core rule enabled by default has an entry. Runner tests assert on field values produced from catalog lookups.

---

## Naming conventions for rule_id

- Prefix matches the check category: `a11y/`, `perf/`, `semantic/`, `bundle/`, `agentic/`
- Slug is lowercase kebab-case, under 40 characters
- For axe-core rules: use the axe rule ID as the slug (e.g. `a11y/image-alt` from axe rule `image-alt`)
- For Lighthouse audits: use the Lighthouse audit ID as the slug (e.g. `perf/render-blocking-insight`)
- For custom checks: choose a slug that describes the violation, not the check mechanism

---

## Text content rules

These apply to all user-facing strings in the catalog and must be enforced in code review.

- Plain ASCII punctuation only. No em dashes, no smart quotes.
- No WCAG jargon in `title_template` or `recommendation`. "Images must have alternative text" not "SC 1.1.1 non-text content failure".
- `title_template` is a short sentence, sentence case, no trailing period.
- `recommendation` starts with a verb. "Add", "Remove", "Split", "Replace", "Update".
- No passive voice in `recommendation`. "Add alt text to each image" not "Alt text should be added".

---

## Catalog sub-module structure

Each sub-module imports `CatalogEntry` from `entry.ts` and narrows `source` with the type argument, so an entry filed under the wrong source fails the typecheck. `entry.ts` imports only types, so no catalog file imports `index.ts` and no cycle forms.

```typescript
// axe.ts pattern
import type { CatalogEntry } from "./entry.js";

const axeCatalog: Record<string, CatalogEntry<"axe">> = {
  "a11y/image-alt": {
    rule_id: "a11y/image-alt",
    source: "axe",
    vendor_rule_id: "image-alt",
    category: "a11y",
    default_severity: "critical",
    default_effort: "low",
    wcag: "1.1.1",
    title_template: "Images must have alternative text",
    description_template: "Images without alt text are invisible to screen reader users.",
    recommendation:
      'Add a descriptive alt attribute to each image, or alt="" for decorative images.',
  },
  // ...
};

export { axeCatalog };
```
