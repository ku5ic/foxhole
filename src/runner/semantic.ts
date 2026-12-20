import type { Page } from "playwright";

import { z } from "zod";

import { RunnerError } from "../errors.js";
import { catalog, catalogText } from "../catalog/index.js";
import type { CatalogText } from "../catalog/index.js";
import { domSourceReader, parseSourceCandidate } from "./dom-source.js";
import { buildSemanticPath, buildTextFingerprint } from "./finding-id.js";
import { makeFinding } from "./make-finding.js";
import { parseEngineOutput } from "./parse-output.js";
import { plainRuleId, sanitizeSelector } from "./sanitize.js";
import type { RunnerFinding, SourceMapsMode } from "../types/index.js";

interface SemanticRunnerResult {
  findings: RunnerFinding[];
}

const semanticIssueSchema = z.object({
  selector: z.string().nullable(),
  detail: z.string(),
  outerHTML: z.string().nullable(),
  // The page script's read of the element's source, checked on its own by parseSourceCandidate.
  source: z.unknown().optional(),
});

const semanticCheckResultSchema = z.object({
  check: z.string(),
  issues: z.array(semanticIssueSchema),
});

const semanticResultsSchema = z.array(semanticCheckResultSchema);

type SemanticCheckResult = z.infer<typeof semanticCheckResultSchema>;

function parseSemanticResults(raw: unknown): SemanticCheckResult[] {
  return parseEngineOutput(semanticResultsSchema, raw, "semantic check output");
}

// Called with the source reader. Every issue reads its element's source while the script still
// holds the element, since the tag-name selector an issue keeps can't find it again.
const SEMANTIC_CHECKS_SCRIPT = `(readSource) => {
  const issue = (element, selector, detail) => ({
    selector,
    detail,
    outerHTML: element.outerHTML.slice(0, 500),
    source: readSource(element),
  });
  const checks = [];

  const h1s = document.querySelectorAll("h1");
  if (h1s.length === 0) {
    checks.push({ check: "missing-h1", issues: [{ selector: null, detail: "Page has no h1 element", outerHTML: null }] });
  } else if (h1s.length > 1) {
    checks.push({
      check: "multiple-h1",
      issues: Array.from(h1s).slice(1).map(el => issue(el, el.tagName.toLowerCase(), "Page has more than one h1 element"))
    });
  }

  const headings = document.querySelectorAll("h1, h2, h3, h4, h5, h6");
  let prevLevel = 0;
  for (const heading of headings) {
    const level = parseInt(heading.tagName.charAt(1), 10);
    if (prevLevel > 0 && level > prevLevel + 1) {
      checks.push({
        check: "skipped-heading-level",
        issues: [issue(heading, heading.tagName.toLowerCase(), "Heading level skipped from h" + prevLevel + " to h" + level)]
      });
    }
    prevLevel = level;
  }

  const interactives = document.querySelectorAll("button, a");
  const noText = [];
  for (const el of interactives) {
    const text = (el.textContent || "").trim() || el.getAttribute("aria-label") || el.getAttribute("title") || "";
    if (text === "") {
      noText.push(issue(el, el.tagName.toLowerCase(), el.tagName.toLowerCase() + " has no accessible text"));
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
      unlabeled.push(issue(input, input.tagName.toLowerCase(), "Form input has no associated label"));
    }
  }
  if (unlabeled.length > 0) checks.push({ check: "input-no-label", issues: unlabeled });

  const images = document.querySelectorAll("img");
  const noAlt = [];
  for (const img of images) {
    if (!img.hasAttribute("alt")) {
      noAlt.push(issue(img, "img", "Image has no alt attribute"));
    }
  }
  if (noAlt.length > 0) checks.push({ check: "img-no-alt", issues: noAlt });

  const fakeButtons = document.querySelectorAll('div[role="button"], span[role="button"]');
  const noKeyboard = [];
  for (const el of fakeButtons) {
    if (!el.hasAttribute("tabindex")) {
      noKeyboard.push(issue(el, el.tagName.toLowerCase() + '[role="button"]', "Element with role=button has no tabindex for keyboard access"));
    }
  }
  if (noKeyboard.length > 0) checks.push({ check: "fake-button-no-keyboard", issues: noKeyboard });

  return checks;
}`;

// What a check name becomes when the audited page rewrote it into something other than a plain id.
const UNREADABLE_CHECK = "unknown-check";

function uncatalogedCheckTitle(check: string): string {
  return check === UNREADABLE_CHECK
    ? "Semantic check with an unreadable name failed"
    : `Semantic check ${check} failed`;
}

function mapSemanticResultToFindings(
  result: SemanticCheckResult,
  pageUrl: string,
): RunnerFinding[] {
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
      sourceCandidate: parseSourceCandidate(issue.source),
    });
  });
}

async function runSemanticChecks(
  page: Page,
  pageUrl: string,
  sourceMaps: SourceMapsMode,
): Promise<SemanticRunnerResult> {
  try {
    const rawResults: unknown = await page.evaluate(
      `(${SEMANTIC_CHECKS_SCRIPT})(${domSourceReader(sourceMaps)})`,
    );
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
