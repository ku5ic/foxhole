import type { Page } from "playwright";

import { z } from "zod";

import { RunnerError } from "../errors.js";
import { catalog, catalogText } from "../catalog/index.js";
import type { CatalogText } from "../catalog/index.js";
import { buildSemanticPath, buildTextFingerprint } from "./finding-id.js";
import { makeFinding } from "./make-finding.js";
import { parseEngineOutput } from "./parse-output.js";
import { plainRuleId, sanitizeSelector } from "./sanitize.js";
import type { Finding } from "../types/index.js";

interface SemanticRunnerResult {
  findings: Finding[];
}

interface SemanticCheckResult {
  check: string;
  issues: { selector: string | null; detail: string; outerHTML: string | null }[];
}

const semanticIssueSchema = z.object({
  selector: z.string().nullable(),
  detail: z.string(),
  outerHTML: z.string().nullable(),
});

const semanticCheckResultSchema = z.object({
  check: z.string(),
  issues: z.array(semanticIssueSchema),
});

const semanticResultsSchema = z.array(semanticCheckResultSchema);

function parseSemanticResults(raw: unknown): SemanticCheckResult[] {
  return parseEngineOutput(semanticResultsSchema, raw, "semantic check output");
}

const SEMANTIC_CHECKS_SCRIPT = `(() => {
  const checks = [];

  const h1s = document.querySelectorAll("h1");
  if (h1s.length === 0) {
    checks.push({ check: "missing-h1", issues: [{ selector: null, detail: "Page has no h1 element", outerHTML: null }] });
  } else if (h1s.length > 1) {
    checks.push({
      check: "multiple-h1",
      issues: Array.from(h1s).slice(1).map(el => ({
        selector: el.tagName.toLowerCase(),
        detail: "Page has more than one h1 element",
        outerHTML: el.outerHTML.slice(0, 500)
      }))
    });
  }

  const headings = document.querySelectorAll("h1, h2, h3, h4, h5, h6");
  let prevLevel = 0;
  for (const heading of headings) {
    const level = parseInt(heading.tagName.charAt(1), 10);
    if (prevLevel > 0 && level > prevLevel + 1) {
      checks.push({
        check: "skipped-heading-level",
        issues: [{ selector: heading.tagName.toLowerCase(), detail: "Heading level skipped from h" + prevLevel + " to h" + level, outerHTML: heading.outerHTML.slice(0, 500) }]
      });
    }
    prevLevel = level;
  }

  const interactives = document.querySelectorAll("button, a");
  const noText = [];
  for (const el of interactives) {
    const text = (el.textContent || "").trim() || el.getAttribute("aria-label") || el.getAttribute("title") || "";
    if (text === "") {
      noText.push({ selector: el.tagName.toLowerCase(), detail: el.tagName.toLowerCase() + " has no accessible text", outerHTML: el.outerHTML.slice(0, 500) });
    }
  }
  if (noText.length > 0) checks.push({ check: "interactive-no-text", issues: noText });

  const inputs = document.querySelectorAll("input, select, textarea");
  const unlabeled = [];
  for (const input of inputs) {
    if (input.type === "hidden") continue;
    const id = input.getAttribute("id");
    const hasLabel = id ? document.querySelector('label[for="' + CSS.escape(id) + '"]') !== null : false;
    const hasAriaLabel = input.getAttribute("aria-label") !== null;
    const hasAriaLabelledBy = input.getAttribute("aria-labelledby") !== null;
    const wrappedInLabel = input.closest("label") !== null;
    if (!hasLabel && !hasAriaLabel && !hasAriaLabelledBy && !wrappedInLabel) {
      unlabeled.push({ selector: input.tagName.toLowerCase(), detail: "Form input has no associated label", outerHTML: input.outerHTML.slice(0, 500) });
    }
  }
  if (unlabeled.length > 0) checks.push({ check: "input-no-label", issues: unlabeled });

  const images = document.querySelectorAll("img");
  const noAlt = [];
  for (const img of images) {
    if (!img.hasAttribute("alt")) {
      noAlt.push({ selector: "img", detail: "Image has no alt attribute", outerHTML: img.outerHTML.slice(0, 500) });
    }
  }
  if (noAlt.length > 0) checks.push({ check: "img-no-alt", issues: noAlt });

  const fakeButtons = document.querySelectorAll('div[role="button"], span[role="button"]');
  const noKeyboard = [];
  for (const el of fakeButtons) {
    if (!el.hasAttribute("tabindex")) {
      noKeyboard.push({ selector: el.tagName.toLowerCase() + '[role="button"]', detail: "Element with role=button has no tabindex for keyboard access", outerHTML: el.outerHTML.slice(0, 500) });
    }
  }
  if (noKeyboard.length > 0) checks.push({ check: "fake-button-no-keyboard", issues: noKeyboard });

  return checks;
})()`;

// What a check name becomes when the audited page rewrote it into something other than a plain id.
const UNREADABLE_CHECK = "unknown-check";

function uncatalogedCheckTitle(check: string): string {
  return check === UNREADABLE_CHECK
    ? "Semantic check with an unreadable name failed"
    : `Semantic check ${check} failed`;
}

function mapSemanticResultToFindings(result: SemanticCheckResult, pageUrl: string): Finding[] {
  const check = plainRuleId(result.check, UNREADABLE_CHECK);
  const ruleId = `semantic/${check}`;
  const entry = catalog[ruleId];
  const text: Omit<CatalogText, "description"> = entry
    ? catalogText(entry)
    : {
        severity: "minor",
        effort: "low",
        title: uncatalogedCheckTitle(check),
        recommendation: "Review and fix the semantic issue.",
      };

  return result.issues.map((issue) => {
    const semanticPath = issue.outerHTML === null ? "" : buildSemanticPath(issue.outerHTML);
    const textFingerprint = buildTextFingerprint({ ruleId: check, detail: issue.detail });
    return makeFinding({
      ...text,
      category: "semantic",
      ruleId,
      pageUrl,
      description: issue.detail,
      textFingerprint,
      semanticPath,
      selector: issue.selector === null ? null : sanitizeSelector(issue.selector),
    });
  });
}

async function runSemanticChecks(page: Page, pageUrl: string): Promise<SemanticRunnerResult> {
  try {
    const rawResults: unknown = await page.evaluate(SEMANTIC_CHECKS_SCRIPT);
    const results = parseSemanticResults(rawResults);

    const findings = results.flatMap((result) => mapSemanticResultToFindings(result, pageUrl));

    return { findings };
  } catch (cause) {
    throw new RunnerError("Failed to run semantic checks", cause);
  }
}

export { runSemanticChecks };
/**
@internal
*/
export { mapSemanticResultToFindings, parseSemanticResults };
/**
@internal
*/
export type { SemanticCheckResult };
