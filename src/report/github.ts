import { erroredChecks } from "./errored-checks.js";
import type { AuditReport, Fix, Severity } from "../types/index.js";

const ANNOTATION_LEVELS: Record<Severity, "error" | "warning" | "notice"> = {
  critical: "error",
  major: "warning",
  minor: "notice",
};

const PAGES_NAMED = 3;

// The runner's own escaping (actions/runner ActionCommand.cs). Without it, a newline in page
// text would end the annotation and start a forged workflow command.
function escapeData(text: string): string {
  return text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

function escapeProperty(text: string): string {
  return escapeData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
}

function annotation(level: string, title: string, message: string): string {
  return `::${level} title=${escapeProperty(title)}::${escapeData(message)}`;
}

function describePages(pages: string[]): string {
  const noun = pages.length === 1 ? "page" : "pages";
  const named = pages.slice(0, PAGES_NAMED).join(", ");
  const more = pages.length > PAGES_NAMED ? ` and ${String(pages.length - PAGES_NAMED)} more` : "";
  return `${String(pages.length)} ${noun} (${named}${more})`;
}

function fixAnnotation(fix: Fix): string {
  return annotation(
    ANNOTATION_LEVELS[fix.severity],
    fix.title,
    `${fix.rule_id} on ${describePages(fix.pages_affected)}. ${fix.recommendation}`,
  );
}

// Workflow command lines for GitHub Actions: one per errored check, then one per fix in rank
// order, since GitHub shows only the first 10 errors and 10 warnings of a step.
function renderGithubAnnotations(report: AuditReport): string {
  const errored = erroredChecks(report).map((check) =>
    annotation("error", `${check.label} check errored`, `${check.url}: ${check.message}`),
  );
  const lines = [...errored, ...report.prioritized_fixes.map((fix) => fixAnnotation(fix))];
  return lines.map((line) => `${line}\n`).join("");
}

export { renderGithubAnnotations };
