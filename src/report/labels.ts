import type { CheckCategory, Finding } from "../types/index.js";

const CATEGORY_LABELS: Record<CheckCategory, string> = {
  perf: "Performance",
  a11y: "Accessibility",
  semantic: "Semantic HTML",
  bundle: "Bundle",
  agentic: "Agentic browsing",
};

// A finding in one line. Every bundle finding of a rule has the same title and no selector, so its
// description, which names the resource and its size, goes with it.
function findingLine(finding: Finding): string {
  return finding.category === "bundle" ? `${finding.title}: ${finding.description}` : finding.title;
}

export { CATEGORY_LABELS, findingLine };
