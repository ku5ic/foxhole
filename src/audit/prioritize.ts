import { catalog } from "../catalog/index.js";
import { pageKey } from "../runner/finding-id.js";
import type { CheckCategory, Effort, Finding, Fix, Severity } from "../types/index.js";

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 1,
  major: 2,
  minor: 3,
};

const EFFORT_COST: Record<Effort, number> = {
  low: 1,
  medium: 2,
  high: 3,
};

// The most severe finding's severity, and the highest effort, so a fix reflects the worst case
// rather than whichever finding arrived first.
function worstCase(findings: [Finding, ...Finding[]]): { severity: Severity; effort: Effort } {
  let { severity, effort } = findings[0];
  for (const finding of findings) {
    if (SEVERITY_RANK[finding.severity] < SEVERITY_RANK[severity]) severity = finding.severity;
    if (EFFORT_COST[finding.effort] > EFFORT_COST[effort]) effort = finding.effort;
  }
  return { severity, effort };
}

// What the fix resolves, and how much of it a --baseline report already accepted.
function describeFix(findings: Finding[], severity: Severity, category: CheckCategory): string {
  const count = findings.length;
  const categoryLabel = category === "a11y" ? "accessibility" : category;
  const subject = `${String(count)} ${severity} ${categoryLabel} ${count === 1 ? "finding" : "findings"}`;
  const accepted = findings.filter((finding) => finding.accepted).length;
  if (accepted === count) return `${subject}, all accepted by the baseline.`;
  const known = accepted === 0 ? "" : `, ${String(accepted)} accepted by the baseline`;
  return `${subject} that should be addressed${known}.`;
}

function buildFix(findings: [Finding, ...Finding[]]): Fix {
  const [first] = findings;
  const { severity, effort } = worstCase(findings);
  return {
    rank: SEVERITY_RANK[severity],
    finding_ids: findings.map((f) => f.id),
    rule_id: first.rule_id,
    title: catalog[first.rule_id]?.title_template ?? first.title,
    description: describeFix(findings, severity, first.category),
    recommendation: catalog[first.rule_id]?.recommendation ?? first.recommendation,
    effort,
    severity,
    category: first.category,
    pages_affected: [...new Set(findings.map((f) => f.url))],
    docs_url: first.docs_url,
  };
}

// Most severe first, then the cheapest to fix, then the one resolving the most findings.
function compareFixes(a: Fix, b: Fix): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.effort !== b.effort) return EFFORT_COST[a.effort] - EFFORT_COST[b.effort];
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

interface FixFilters {
  severity?: Severity[] | undefined;
  category?: CheckCategory[] | undefined;
  // A page URL, matched by path and query so a --build run's port does not matter.
  page?: string | undefined;
}

// Fixes matching every filter given, in rank order.
function filterFixes(fixes: Fix[], filters: FixFilters): Fix[] {
  const page = filters.page === undefined ? undefined : pageKey(filters.page);
  return fixes.filter(
    (fix) =>
      (filters.severity?.includes(fix.severity) ?? true) &&
      (filters.category?.includes(fix.category) ?? true) &&
      (page === undefined || fix.pages_affected.some((url) => pageKey(url) === page)),
  );
}

export { filterFixes, prioritizeFindings, SEVERITY_RANK };
