import path from "node:path";

import { linkableDocsUrl } from "./docs-url.js";
import { CATEGORY_LABELS } from "./labels.js";
import { wasRequested } from "./requested.js";
import { relativeSourcePath } from "./source-path.js";
import { severitySchema } from "../types/schema.js";
import type {
  AuditReport,
  CategorySummary,
  Finding,
  Fix,
  PageResult,
  PerformanceMetrics,
  SourceLocation,
} from "../types/index.js";

const LINE_BREAK = /\r\n?|\n/g;

// Text opening a line starts a block with one of these: a list number or a heading or bullet
// marker followed by a space, or a run of three that makes a rule, a fence or an underline.
const LIST_NUMBER = /^\d{1,9}(?=[.)](?:\s|$))/;
const BLOCK_MARKER = /^(?:#{1,6}|[+*-])(?=\s|$)|^([-*_=~])(?=(?:\s*\1){2})/;

// Page-derived strings (URLs, error messages, finding text) and report-file fields must not open
// code spans, HTML tags, links, table cells or new block lines when the report is rendered.
function sanitizeMarkdownText(text: string): string {
  return text
    .replaceAll(LINE_BREAK, " ")
    .replaceAll(/[\\`<>[\]()|]/g, String.raw`\$&`)
    .trimStart()
    .replace(LIST_NUMBER, "$&\\")
    .replace(BLOCK_MARKER, String.raw`\$&`);
}

// For text that never carries a link of foxhole's own: error messages, which quote the audited
// page, and fields a report file can set. A bare URL in it is kept from autolinking.
function sanitizeUnlinkedText(text: string): string {
  return sanitizeMarkdownText(text)
    .replaceAll("://", String.raw`\://`)
    .replaceAll(/\bwww(?=\.)/gi, "$&\\");
}

// A code span ends at a backtick and a block at a line break, so neither may appear inside one.
function inlineCode(text: string): string {
  return `\`${text.replaceAll(LINE_BREAK, " ").replaceAll("`", "")}\``;
}

// Fence info strings by source extension. Only these are written, since a report file can set the
// path, and a backtick in an info string would break the fence.
const FENCE_LANGUAGES = new Map([
  [".svelte", "svelte"],
  [".vue", "vue"],
  [".jsx", "jsx"],
  [".tsx", "tsx"],
  [".ts", "ts"],
  [".js", "js"],
  [".mjs", "js"],
]);

// The snippet is shown as it is in the file, in a fence one backtick longer than the longest run
// in it, so no line of it can close the fence.
function snippetLines(file: string, snippet: string): string[] {
  const longestRun = Math.max(2, ...(snippet.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  const language = FENCE_LANGUAGES.get(path.extname(file)) ?? "";
  return [`${fence}${language}`, ...snippet.split(LINE_BREAK), fence];
}

function sourceLines(source: SourceLocation): string[] {
  const { file, line, column, snippet } = source;
  const shown = relativeSourcePath(file) ?? file;
  return [
    `**Source:** ${sanitizeUnlinkedText(shown)}:${String(line)}:${String(column)}`,
    ...(snippet === null ? [] : snippetLines(file, snippet)),
  ];
}

function docsLines(ruleId: string, docsUrl: string | null): string[] {
  const url = linkableDocsUrl(docsUrl);
  return url === null ? [] : [`**Docs:** [${sanitizeMarkdownText(ruleId)}](${url})`];
}

function formatMs(ms: number): string {
  return `${Math.round(ms).toLocaleString("en-US")}ms`;
}

function capitalize(word: string): string {
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function renderTitle(report: AuditReport): string {
  const date = report.meta.audited_at;
  const durationSec = (report.meta.duration_ms / 1000).toFixed(1);
  const lines = ["# Foxhole Audit Report", ""];

  if (report.pages.length === 1) {
    const url = report.pages[0]?.url ?? "unknown";
    lines.push(`**URL:** ${sanitizeMarkdownText(url)}`);
  } else {
    lines.push(`**Pages audited (${String(report.pages.length)}):**`, "");
    for (const page of report.pages) {
      lines.push(`- ${sanitizeMarkdownText(page.url)}`);
    }
    lines.push("");
  }

  lines.push(`**Audited:** ${date}`, `**Duration:** ${durationSec}s`, "");
  return lines.join("\n");
}

function renderSummary(report: AuditReport): string {
  return ["## Summary", "", sanitizeUnlinkedText(report.summary), ""].join("\n");
}

function renderScore(report: AuditReport): string {
  const threshold = report.meta.threshold;
  // Only show Pass/Fail when a threshold is configured; without one there is no pass/fail concept.
  let statusLabel: string | null = null;
  if (threshold !== null) {
    statusLabel = report.meta.passed ? "Pass" : `Below threshold (${String(threshold)})`;
  }

  const scoreLine =
    statusLabel === null
      ? `**${String(report.score)} / 100**`
      : `**${String(report.score)} / 100** - ${statusLabel}`;

  const lines = ["## Score", "", scoreLine];

  const firstMetrics = report.pages[0]?.metrics;
  if (
    report.meta.checks_run.includes("perf") &&
    firstMetrics?.performance_score !== null &&
    firstMetrics?.performance_score !== undefined
  ) {
    lines.push(`Lighthouse performance score: ${String(firstMetrics.performance_score)}.`);
  }

  lines.push("");
  return lines.join("\n");
}

// "**Errors:**" or "**Skipped:**" and each category's message, or nothing when none has that status.
function messageListLines(
  title: string,
  status: CategorySummary["status"],
  categories: CategorySummary[],
): string[] {
  const entries = categories
    .filter((cat) => cat.status === status)
    .map(
      (cat) =>
        `- ${CATEGORY_LABELS[cat.category]}: ${sanitizeUnlinkedText(cat.error?.message ?? "")}`,
    );
  return entries.length === 0 ? [] : ["", `**${title}:**`, "", ...entries];
}

function categoryRow(cat: CategorySummary): string {
  const label = CATEGORY_LABELS[cat.category];
  return cat.status === "ok"
    ? `| ${label} | ${String(cat.score)} | ${String(cat.critical_count)} | ${String(cat.major_count)} | ${String(cat.minor_count)} |`
    : `| ${label} | ${cat.status} | - | - | - |`;
}

// Returns the category table rows and the Errors and Skipped lists as lines, without a section
// heading. Returns an empty array when no category was requested.
function renderCategoryTableLines(categories: CategorySummary[]): string[] {
  const renderable = categories.filter((cat) => wasRequested(cat));
  if (renderable.length === 0) return [];

  return [
    "| Category | Score | Critical | Major | Minor |",
    "| --- | --- | --- | --- | --- |",
    ...renderable.map((cat) => categoryRow(cat)),
    ...messageListLines("Errors", "errored", renderable),
    ...messageListLines("Skipped", "skipped", renderable),
  ];
}

function renderCategories(categories: CategorySummary[]): string {
  const tableLines = renderCategoryTableLines(categories);
  return tableLines.length === 0 ? "" : ["## Categories", "", ...tableLines, ""].join("\n");
}

function renderResultsByPage(pages: PageResult[]): string {
  const lines = ["## Results by page", ""];

  for (const page of pages) {
    lines.push(
      `### ${sanitizeMarkdownText(page.url)} - score ${String(page.score)}`,
      "",
      ...renderCategoryTableLines(page.categories),
      "",
    );
  }

  return lines.join("\n");
}

function renderFixes(fixes: Fix[]): string {
  if (fixes.length === 0) return "";

  const lines = ["## Prioritized fixes", ""];

  for (const fix of fixes) {
    lines.push(
      `### ${String(fix.rank)}. ${sanitizeMarkdownText(fix.title)}`,
      "",
      `**Effort:** ${capitalize(fix.effort)} | **Severity:** ${capitalize(fix.severity)} | **Category:** ${CATEGORY_LABELS[fix.category]}`,
      "",
      sanitizeUnlinkedText(fix.description),
      "",
      // A 1.x report's fixes carry no recommendation.
      ...(fix.recommendation === ""
        ? []
        : [`**Fix:** ${sanitizeMarkdownText(fix.recommendation)}`, ""]),
      ...docsLines(fix.rule_id, fix.docs_url).flatMap((line) => [line, ""]),
      `Resolves: ${sanitizeUnlinkedText(fix.finding_ids.join(", "))}`,
      "",
      "---",
      "",
    );
  }

  return lines.join("\n");
}

function findingHeading(finding: Finding): string {
  const kindTag = finding.kind === "framework" ? " (framework)" : "";
  const acceptedTag = finding.accepted ? " (accepted)" : "";
  return `#### [${capitalize(finding.severity)}] ${sanitizeMarkdownText(finding.title)}${kindTag}${acceptedTag}`;
}

function renderFinding(finding: Finding): string[] {
  const lines = [findingHeading(finding), ""];
  if (finding.description) lines.push(sanitizeMarkdownText(finding.description), "");
  lines.push(`**Page:** ${sanitizeMarkdownText(finding.url)}`);
  if (finding.selector !== null && finding.selector !== "")
    lines.push(`**Selector:** ${inlineCode(finding.selector)}`);
  if (finding.detail !== null && finding.detail !== "")
    lines.push(`**Detail:** ${sanitizeUnlinkedText(finding.detail)}`);
  if (finding.wcag !== null && finding.wcag !== "")
    lines.push(`**WCAG:** ${sanitizeUnlinkedText(finding.wcag)}`);
  if (finding.source) lines.push(...sourceLines(finding.source));
  lines.push(
    `**Recommendation:** ${sanitizeMarkdownText(finding.recommendation)}`,
    ...docsLines(finding.rule_id, finding.docs_url),
    "",
    "---",
    "",
  );
  return lines;
}

function renderFindings(findings: Finding[]): string {
  if (findings.length === 0) return "";

  const lines = ["## Findings", ""];
  const byCategory = Map.groupBy(findings, (finding) => finding.category);
  for (const [category, catFindings] of byCategory) {
    lines.push(`### ${CATEGORY_LABELS[category]}`, "");
    const sorted = catFindings.toSorted(
      (a, b) =>
        severitySchema.options.indexOf(a.severity) - severitySchema.options.indexOf(b.severity),
    );
    lines.push(...sorted.flatMap((finding) => renderFinding(finding)));
  }
  return lines.join("\n");
}

function metricRows(metrics: PerformanceMetrics): string[] {
  const lines: string[] = [];

  if (metrics.lcp !== null) lines.push(`| LCP | ${formatMs(metrics.lcp)} |`);
  // Lighthouse lab runs have no real input, so this is max-potential-fid, not field FID.
  if (metrics.fid !== null) lines.push(`| Max Potential FID | ${formatMs(metrics.fid)} |`);
  if (metrics.fcp !== null) lines.push(`| FCP | ${formatMs(metrics.fcp)} |`);
  if (metrics.tbt !== null) lines.push(`| TBT | ${formatMs(metrics.tbt)} |`);
  if (metrics.cls !== null) lines.push(`| CLS | ${String(metrics.cls)} |`);
  if (metrics.ttfb !== null) lines.push(`| TTFB | ${formatMs(metrics.ttfb)} |`);
  if (metrics.performance_score !== null)
    lines.push(`| Performance score | ${String(metrics.performance_score)} |`);
  if (metrics.bundle_size !== null) {
    if (metrics.framework_bundle_size === null) {
      lines.push(`| Bundle size | ${formatKb(metrics.bundle_size)} |`);
    } else {
      const appBytes = metrics.bundle_size - metrics.framework_bundle_size;
      lines.push(
        `| Framework bundle size | ${formatKb(metrics.framework_bundle_size)} |`,
        `| Application bundle size | ${formatKb(appBytes)} |`,
        `| Total bundle size | ${formatKb(metrics.bundle_size)} |`,
      );
    }
  }

  return lines;
}

const METRICS_TABLE_HEADER = ["| Metric | Value |", "| --- | --- |"];

// One table for a single page; with several, one table under each measured page's URL. Nothing
// when no page has a metric, as when perf errored or was skipped everywhere.
function renderMetrics(pages: PageResult[]): string | undefined {
  const measured = pages
    .map((page) => ({ url: page.url, rows: metricRows(page.metrics) }))
    .filter(({ rows }) => rows.length > 0);
  const [onlyPage] = measured;
  if (onlyPage === undefined) return undefined;
  if (pages.length === 1) {
    return ["## Performance metrics", "", ...METRICS_TABLE_HEADER, ...onlyPage.rows, ""].join("\n");
  }
  const lines = ["## Performance metrics", ""];
  for (const { url, rows } of measured) {
    lines.push(`### ${sanitizeMarkdownText(url)}`, "", ...METRICS_TABLE_HEADER, ...rows, "");
  }
  return lines.join("\n");
}

function renderMeta(report: AuditReport): string {
  const lines = [
    "## Run details",
    "",
    "| | |",
    "| --- | --- |",
    `| Foxhole version | ${sanitizeUnlinkedText(report.meta.foxhole_version)} |`,
    `| Node version | ${sanitizeUnlinkedText(report.meta.node_version)} |`,
    `| Platform | ${sanitizeUnlinkedText(report.meta.platform)} |`,
    `| Input mode | ${report.meta.input_mode} |`,
    `| Checks run | ${report.meta.checks_run.join(", ")} |`,
    `| Duration | ${report.meta.duration_ms.toLocaleString("en-US")}ms |`,
    "",
  ];

  return lines.join("\n");
}

function summarySections(report: AuditReport): string[] {
  const categoriesSection =
    report.pages.length > 1
      ? renderResultsByPage(report.pages)
      : renderCategories(report.pages.flatMap((p) => p.categories));

  return [
    renderTitle(report),
    renderSummary(report),
    renderScore(report),
    categoriesSection,
    renderFixes(report.prioritized_fixes),
  ];
}

// The report without findings, metrics, or run details, sized for a CI job summary.
function renderMarkdownSummary(report: AuditReport): string {
  return summarySections(report).join("\n");
}

function renderMarkdownReport(report: AuditReport): string {
  const allFindings = report.pages.flatMap((p) => p.findings);
  const hasPerf = report.meta.checks_run.includes("perf");

  const sections = [...summarySections(report), renderFindings(allFindings)];

  const metrics = hasPerf ? renderMetrics(report.pages) : undefined;
  if (metrics !== undefined) sections.push(metrics);

  sections.push(renderMeta(report));

  return sections.join("\n");
}

export { renderMarkdownReport, renderMarkdownSummary };
