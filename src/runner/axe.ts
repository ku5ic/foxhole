import fs from "node:fs";
import { createRequire } from "node:module";

import type { Page } from "playwright";
import { z } from "zod";

import { RunnerError } from "../errors.js";
import { catalog, catalogText } from "../catalog/index.js";
import { domSourceReader, parseSourceCandidate } from "./dom-source.js";
import { buildSemanticPath, buildTextFingerprint } from "./finding-id.js";
import { makeFinding } from "./make-finding.js";
import { parseEngineOutput } from "./parse-output.js";
import type { MakeFindingArgs } from "./make-finding.js";
import { plainRuleId, sanitizeSelector } from "./sanitize.js";
import type { RunnerFinding, Severity, SourceMapsMode } from "../types/index.js";

interface AxeRunnerResult {
  findings: RunnerFinding[];
}

// One entry per frame. An element in a shadow root has a list instead of a string, one selector
// per root from the outermost host in, joined here into the path its finding shows.
const shadowPathSchema = z.array(z.string()).transform((path) => path.join(" "));
const axeTargetSchema = z.array(z.union([z.string(), shadowPathSchema]));

const axeNodeSchema = z.object({
  target: axeTargetSchema,
  html: z.string(),
  failureSummary: z.string().optional(),
  // The page script's read of the element's source, checked on its own by parseSourceCandidate.
  source: z.unknown().optional(),
});

// axe's failure summary comes back from the audited page, so a page could pad it to megabytes.
const MAX_DETAIL_LENGTH = 1000;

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

type AxeViolation = z.infer<typeof axeViolationSchema>;

function parseAxeViolations(raw: unknown): AxeViolation[] {
  return parseEngineOutput(axeViolationsSchema, raw, "axe-core output");
}

const AXE_RULE_LIST_URL =
  "https://github.com/dequelabs/axe-core/blob/develop/doc/rule-descriptions.md";

// A Map, since impact comes from the audited page and a plain object answers "constructor".
const SEVERITY_MAP = new Map<string, Severity>([
  ["critical", "critical"],
  ["serious", "critical"],
  ["moderate", "major"],
  ["minor", "minor"],
]);

function mapAxeImpactToSeverity(impact = ""): Severity {
  return SEVERITY_MAP.get(impact) ?? "major";
}

function extractWcag(tags: string[]): string | null {
  for (const tag of tags) {
    if (!/^wcag\d+$/.test(tag)) continue;
    const digits = tag.slice(4);
    if (digits.length < 3) continue;
    const major = digits[0];
    const minor = digits[1];
    const clause = digits.slice(2);
    if (major !== undefined && minor !== undefined) return `${major}.${minor}.${clause}`;
  }
  return null;
}

type AxeRuleText = Pick<
  MakeFindingArgs,
  "severity" | "effort" | "wcag" | "title" | "description" | "recommendation"
>;

// What a violation's rule id becomes when it is not a plain axe rule id.
const UNREADABLE_RULE_ID = "unknown-rule";

function uncatalogedRuleText(
  id: string,
): Pick<AxeRuleText, "title" | "description" | "recommendation"> {
  if (id === UNREADABLE_RULE_ID) {
    return {
      title: "Accessibility rule with an unreadable id failed",
      description:
        "axe-core reported a violation whose rule id is empty, longer than 64 characters, or has characters other than a-z, 0-9 and hyphens. No axe-core rule id looks like that, and axe runs inside the audited page, where a script can rewrite its results.",
      recommendation:
        "Check the page's scripts for code that changes axe-core results, then audit the page again.",
    };
  }
  return {
    title: `Accessibility rule ${id} failed`,
    description: `axe-core reported a violation of ${id}, a rule the foxhole catalog does not describe.`,
    recommendation: `Look up ${id} in the axe-core rule list: ${AXE_RULE_LIST_URL}`,
  };
}

// The catalog's text for a rule, or text built here for one the catalog lacks: axe runs inside
// the audited page, so its own help text and URL are page-controlled.
function describeAxeRule(id: string, violation: AxeViolation): AxeRuleText {
  const entry = catalog[`a11y/${id}`];
  if (entry) return { ...catalogText(entry), wcag: entry.wcag };
  return {
    severity: mapAxeImpactToSeverity(violation.impact),
    effort: "medium",
    wcag: extractWcag(violation.tags),
    ...uncatalogedRuleText(id),
  };
}

function mapAxeViolationToFindings(violation: AxeViolation, pageUrl: string): RunnerFinding[] {
  const id = plainRuleId(violation.id, UNREADABLE_RULE_ID);
  const shared = {
    ...describeAxeRule(id, violation),
    category: "a11y" as const,
    ruleId: `a11y/${id}`,
    pageUrl,
    docsUrl: id === UNREADABLE_RULE_ID ? null : axeDocsUrl(id),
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
      detail: node.failureSummary?.slice(0, MAX_DETAIL_LENGTH) ?? null,
      sourceCandidate: parseSourceCandidate(node.source),
    });
  });
}

// Read on the first a11y check, then kept for the rest of the process.
const axeSourceCache: { source?: string; docsBase?: string } = {};

// Resolved the way Node resolves imports, so a hoisted install finds axe-core beside foxhole.
function readAxeSource(): string {
  axeSourceCache.source ??= fs.readFileSync(
    createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
    "utf8",
  );
  return axeSourceCache.source;
}

const axePackageSchema = z.object({ version: z.string() });

// Deque's rule pages, versioned the way axe builds its own helpUrl (major.minor). axe's helpUrl
// itself comes back from the audited page, so foxhole builds the link from the installed version.
function readAxeDocsBase(): string {
  const { version } = axePackageSchema.parse(
    createRequire(import.meta.url)("axe-core/package.json"),
  );
  return `https://dequeuniversity.com/rules/axe/${version.split(".").slice(0, 2).join(".")}/`;
}

function axeDocsUrl(ruleId: string): string {
  axeSourceCache.docsBase ??= readAxeDocsBase();
  return `${axeSourceCache.docsBase}${ruleId}`;
}

// Each node's element is found by its raw target while the page still holds it: the sanitized
// selector a finding keeps has lost its combinators. A target of more than one selector reaches
// into a frame and a list reaches into a shadow root. Neither is looked up, since the document
// would match a list as alternatives and find another element.
function axeScript(sourceMaps: SourceMapsMode): string {
  return `
    (async () => {
      const readSource = ${domSourceReader(sourceMaps)};
      const sourceOf = (target) => {
        try {
          const inDocument = target.length === 1 && typeof target[0] === "string";
          const element = inDocument ? document.querySelector(target[0]) : null;
          return element ? readSource(element) : null;
        } catch {
          return null;
        }
      };
      const result = await window.axe.run();
      for (const violation of result.violations) {
        for (const node of violation.nodes) node.source = sourceOf(node.target);
      }
      return result.violations;
    })()
  `;
}

async function runAxe(
  page: Page,
  pageUrl: string,
  sourceMaps: SourceMapsMode,
): Promise<AxeRunnerResult> {
  const axeSource = readAxeSource();

  try {
    await page.addScriptTag({ content: axeSource });

    const rawViolations: unknown = await page.evaluate(axeScript(sourceMaps));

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
