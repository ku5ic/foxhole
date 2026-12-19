import type { Finding, PageResult } from "../types/index.js";

function countSentence(findings: Finding[], criticalCount: number): string {
  if (findings.length === 0) return "No issues were found.";
  const majorCount = findings.filter((f) => f.severity === "major").length;
  const minorCount = findings.filter((f) => f.severity === "minor").length;
  return `Found ${String(findings.length)} ${findings.length === 1 ? "issue" : "issues"}: ${String(criticalCount)} critical, ${String(majorCount)} major, ${String(minorCount)} minor.`;
}

function acceptedSentence(findings: Finding[]): string | null {
  const accepted = findings.filter((finding) => finding.accepted).length;
  return accepted === 0
    ? null
    : `The baseline accepted ${String(accepted)} of them, which the score leaves out.`;
}

function verdictSentence(criticalCount: number, passed: boolean): string | null {
  if (criticalCount > 0) {
    return `This build has ${String(criticalCount)} critical ${criticalCount === 1 ? "issue" : "issues"} that ${criticalCount === 1 ? "requires" : "require"} immediate attention.`;
  }
  return passed ? "This build passes the configured threshold." : null;
}

function runnerErrorSentence(pages: PageResult[]): string | null {
  const erroredCount = pages
    .flatMap((p) => p.categories)
    .filter((c) => c.status === "errored").length;
  return erroredCount === 0
    ? null
    : `${String(erroredCount)} check runner ${erroredCount === 1 ? "error" : "errors"} occurred.`;
}

function summarizeReport(
  pages: PageResult[],
  score: number,
  passed: boolean,
  excludeFramework = false,
): string {
  const allFindings = pages.flatMap((p) => p.findings);
  const criticalCount = allFindings.filter((f) => f.severity === "critical").length;
  const newCriticalCount = allFindings.filter(
    (f) => f.severity === "critical" && !f.accepted,
  ).length;
  const sentences = [
    `Audited ${String(pages.length)} ${pages.length === 1 ? "page" : "pages"} with an overall score of ${String(score)} out of 100.`,
    countSentence(allFindings, criticalCount),
    acceptedSentence(allFindings),
    verdictSentence(newCriticalCount, passed),
    runnerErrorSentence(pages),
    excludeFramework
      ? "Framework findings were excluded from scoring (--exclude-framework)."
      : null,
  ];
  return sentences.filter((sentence) => sentence !== null).join(" ");
}

export { summarizeReport };
