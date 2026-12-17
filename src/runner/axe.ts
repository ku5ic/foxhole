import fs from "node:fs";
import { createRequire } from "node:module";

import type { Page } from "playwright";
import { z } from "zod";

import { RunnerError } from "../errors.js";
import { catalog } from "../catalog/index.js";
import { buildSemanticPath, buildTextFingerprint } from "./finding-id.js";
import { makeFinding } from "./make-finding.js";
import type { MakeFindingArgs } from "./make-finding.js";
import { plainRuleId, sanitizeSelector } from "./sanitize.js";
import type { Finding, Severity } from "../types/index.js";

interface AxeRunnerResult {
  findings: Finding[];
}

interface AxeViolation {
  id: string;
  impact?: string;
  description: string;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: AxeNode[];
}

interface AxeNode {
  target: string[];
  html: string;
}

const axeNodeSchema = z.object({
  target: z.array(z.string()),
  html: z.string(),
});

const axeViolationSchema = z.object({
  id: z.string(),
  impact: z.string().optional(),
  description: z.string(),
  help: z.string(),
  helpUrl: z.string(),
  tags: z.array(z.string()),
  nodes: z.array(axeNodeSchema),
});

const axeViolationsSchema = z.array(axeViolationSchema);

function parseAxeViolations(raw: unknown): AxeViolation[] {
  const result = axeViolationsSchema.safeParse(raw);
  if (!result.success) {
    const issue = result.error.issues[0];
    const detail = issue ? `${issue.path.join(".") || "root"}: ${issue.message}` : "unknown";
    throw new RunnerError(`Unexpected axe-core output shape: ${detail}`);
  }
  // Cast is safe: the Zod schema validates the shape; the mismatch is a TypeScript
  // exactOptionalPropertyTypes artefact (Zod infers `string | undefined` for optional
  // fields, the interface declares only `string`).
  return result.data as AxeViolation[];
}

const AXE_RULE_LIST_URL =
  "https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md";

const SEVERITY_MAP: Record<string, Severity> = {
  critical: "critical",
  serious: "critical",
  moderate: "major",
  minor: "minor",
};

function mapAxeImpactToSeverity(impact: string | undefined): Severity {
  return impact ? (SEVERITY_MAP[impact] ?? "major") : "major";
}

function extractWcag(tags: string[]): string | null {
  for (const tag of tags) {
    if (!/^wcag\d+$/.test(tag)) continue;
    const digits = tag.slice(4);
    if (digits.length < 3) continue;
    const major = digits[0];
    const minor = digits[1];
    const clause = digits.slice(2);
    if (major && minor) return `${major}.${minor}.${clause}`;
  }
  return null;
}

type AxeRuleText = Pick<
  MakeFindingArgs,
  "severity" | "effort" | "wcag" | "title" | "description" | "recommendation"
>;

// The catalog's text for a rule, or text built here for one the catalog lacks: axe runs inside
// the audited page, so its own help text and URL are page-controlled.
function describeAxeRule(id: string, violation: AxeViolation): AxeRuleText {
  const entry = catalog[`a11y/${id}`];
  if (entry) {
    return {
      severity: entry.default_severity,
      effort: entry.default_effort,
      wcag: entry.wcag,
      title: entry.title_template,
      description: entry.description_template,
      recommendation: entry.recommendation,
    };
  }
  return {
    severity: mapAxeImpactToSeverity(violation.impact),
    effort: "medium",
    wcag: extractWcag(violation.tags),
    title: `Accessibility rule ${id} failed`,
    description: `axe-core reported a violation of ${id}, a rule the foxhole catalog does not describe.`,
    recommendation: `Look up ${id} in the axe-core rule list: ${AXE_RULE_LIST_URL}`,
  };
}

function mapAxeViolationToFindings(violation: AxeViolation, pageUrl: string): Finding[] {
  const id = plainRuleId(violation.id, "unknown-rule");
  const shared = {
    ...describeAxeRule(id, violation),
    category: "a11y" as const,
    ruleId: `a11y/${id}`,
    pageUrl,
    impact: violation.impact ?? null,
  };

  if (violation.nodes.length === 0) {
    return [
      makeFinding({
        ...shared,
        textFingerprint: buildTextFingerprint({ ruleId: id, detail: "" }),
      }),
    ];
  }

  return violation.nodes.map((node) => {
    const selectorRaw = node.target[0];
    return makeFinding({
      ...shared,
      textFingerprint: buildTextFingerprint({ ruleId: id, detail: selectorRaw ?? "" }),
      semanticPath: buildSemanticPath(node.html),
      selector: selectorRaw === undefined ? null : sanitizeSelector(selectorRaw),
    });
  });
}

// Read on the first a11y check, then kept for the rest of the process.
const axeSourceCache: { source?: string } = {};

// Resolved the way Node resolves imports, so a hoisted install finds axe-core beside foxhole.
function readAxeSource(): string {
  axeSourceCache.source ??= fs.readFileSync(
    createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    "utf8",
  );
  return axeSourceCache.source;
}

async function runAxe(page: Page, pageUrl: string): Promise<AxeRunnerResult> {
  const axeSource = readAxeSource();

  try {
    await page.addScriptTag({ content: axeSource });

    const rawViolations: unknown = await page.evaluate(`
      (async () => {
        const result = await window.axe.run();
        return result.violations;
      })()
    `);

    const violations = parseAxeViolations(rawViolations);
    const findings = violations.flatMap((violation) =>
      mapAxeViolationToFindings(violation, pageUrl),
    );

    return { findings };
  } catch (cause) {
    throw new RunnerError("Failed to run axe-core against target page", cause);
  }
}

// axe-core's own bookkeeping, read only for defaultAxeRuleIds and checked by schema, so a
// change in axe's internals fails loudly instead of silently.
const tagsSchema = z.array(z.string());
const axeRuleSchema = z.object({ id: z.string(), enabled: z.boolean(), tags: tagsSchema });
const axeInternalsSchema = z.object({
  _audit: z.object({ tagExclude: tagsSchema, rules: z.array(axeRuleSchema) }),
});

// The rules axe.run() runs with no options: enabled ones, minus the tags axe excludes by default
// (experimental, deprecated). The public getRules() lacks the enabled flag.
async function defaultAxeRuleIds(): Promise<Set<string>> {
  const { default: axe } = await import("axe-core");
  const { _audit } = axeInternalsSchema.parse(axe);
  const excluded = new Set(_audit.tagExclude);
  return new Set(
    _audit.rules
      .filter((rule) => rule.enabled && rule.tags.every((tag) => !excluded.has(tag)))
      .map((rule) => rule.id),
  );
}

export { runAxe };
/**
@internal
*/
export { defaultAxeRuleIds, mapAxeViolationToFindings, parseAxeViolations };
/**
@internal
*/
export type { AxeViolation };
