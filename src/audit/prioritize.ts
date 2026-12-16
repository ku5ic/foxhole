import { catalog } from "../catalog/index.js";
import type { Effort, Finding, Fix, Severity } from "../types/index.js";

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 1,
  major: 2,
  minor: 3,
};

const EFFORT_RANK: Record<Effort, number> = {
  high: 1,
  medium: 2,
  low: 3,
};

// The most severe finding's severity, and the highest effort, so a fix reflects the worst case
// rather than whichever finding arrived first.
function worstCase(findings: [Finding, ...Finding[]]): { severity: Severity; effort: Effort } {
  let { severity, effort } = findings[0];
  for (const finding of findings) {
    if (SEVERITY_RANK[finding.severity] < SEVERITY_RANK[severity]) severity = finding.severity;
    if (EFFORT_RANK[finding.effort] < EFFORT_RANK[effort]) effort = finding.effort;
  }
  return { severity, effort };
}

function buildFix(findings: [Finding, ...Finding[]]): Fix {
  const [first] = findings;
  const { severity, effort } = worstCase(findings);
  const count = findings.length;
  const categoryLabel = first.category === "a11y" ? "accessibility" : first.category;
  return {
    rank: SEVERITY_RANK[severity],
    finding_ids: findings.map((f) => f.id),
    rule_id: first.rule_id,
    title: catalog[first.rule_id]?.title_template ?? first.title,
    description: `${String(count)} ${severity} ${categoryLabel} ${count === 1 ? "finding" : "findings"} that should be addressed.`,
    effort,
    severity,
    category: first.category,
    pages_affected: [...new Set(findings.map((f) => f.url))],
  };
}

function compareFixes(a: Fix, b: Fix): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (b.finding_ids.length !== a.finding_ids.length) {
    return b.finding_ids.length - a.finding_ids.length;
  }
  return a.rule_id.localeCompare(b.rule_id);
}

function prioritizeFindings(findings: Finding[]): Fix[] {
  const groups = Map.groupBy(findings, (finding) => finding.rule_id);
  const fixes: Fix[] = [];
  for (const group of groups.values()) {
    const [first, ...rest] = group;
    if (first) fixes.push(buildFix([first, ...rest]));
  }
  return fixes.toSorted(compareFixes).map((fix, index) => ({ ...fix, rank: index + 1 }));
}

export { prioritizeFindings };
