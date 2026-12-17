import type {
  AuditReport,
  Finding,
  PerformanceMetrics,
  RunDiff,
  RunMeta,
  Severity,
} from "../types/index.js";
import { pageKey } from "../runner/finding-id.js";
import { CHECK_ORDER } from "../runner/check-order.js";
import { emptyMetrics } from "../runner/empty-metrics.js";
import { SEVERITY_RANK } from "./prioritize.js";

type RunMetaSnapshot = Pick<
  RunMeta,
  "foxhole_version" | "audited_at" | "perf_profile" | "dependencies"
>;

// "<page path> <category>" for each check that errored or was skipped. Its findings neither
// regress nor resolve, since a check that did not run says nothing about whether an issue was
// fixed. Paths, not URLs, so two --build runs on different ports match.
function unrunChecks(report: AuditReport): Set<string> {
  const unrun = new Set<string>();
  for (const page of report.pages) {
    for (const category of CHECK_ORDER) {
      const summary = page.categories.find((c) => c.category === category);
      if (page.status === "errored" || (summary !== undefined && summary.status !== "ok")) {
        unrun.add(`${pageKey(page.url)} ${category}`);
      }
    }
  }
  return unrun;
}

function collectFindings(report: AuditReport, skip: Set<string>): Map<string, Finding> {
  const map = new Map<string, Finding>();
  const findings = report.pages.flatMap((page) => page.findings);
  for (const finding of findings) {
    if (!skip.has(`${pageKey(finding.url)} ${finding.category}`)) map.set(finding.id, finding);
  }
  return map;
}

function computeMetricsDelta(
  before: PerformanceMetrics,
  after: PerformanceMetrics,
): Partial<PerformanceMetrics> {
  const delta: Partial<PerformanceMetrics> = {};
  const keys: (keyof PerformanceMetrics)[] = [
    "lcp",
    "fid",
    "cls",
    "fcp",
    "ttfb",
    "tbt",
    "performance_score",
    "accessibility_score",
    "bundle_size",
    "framework_bundle_size",
  ];

  for (const key of keys) {
    const beforeVal = before[key];
    const afterVal = after[key];
    if (beforeVal !== null && afterVal !== null) {
      (delta as Partial<Record<keyof PerformanceMetrics, number>>)[key] = afterVal - beforeVal;
    }
  }

  return delta;
}

function parseMajorVersion(version: string): number {
  const dotIdx = version.indexOf(".");
  const major = dotIdx === -1 ? version : version.slice(0, dotIdx);
  return Math.trunc(Number(major));
}

function sortedText(values: string[], separator: string): string {
  return values.toSorted((a, b) => a.localeCompare(b)).join(separator);
}

// Settings that change what a run measures; a difference in any makes the two scores incomparable.
function settingNotes(before: AuditReport, after: AuditReport): string[] {
  const settings: [string, (report: AuditReport) => string][] = [
    ["Perf profile", (report): string => report.meta.perf_profile],
    ["Checks run", (report): string => sortedText(report.meta.checks_run, ",")],
    ["Framework exclusion", (report): string => String(report.meta.exclude_framework)],
    ["Input mode", (report): string => report.meta.input_mode],
    [
      "Audited pages",
      (report): string =>
        sortedText(
          report.pages.map((page) => pageKey(page.url)),
          " ",
        ),
    ],
  ];
  return settings
    .filter(([, read]) => read(before) !== read(after))
    .map(([label, read]) => `${label} changed from "${read(before)}" to "${read(after)}".`);
}

// Versions whose major change makes two runs incomparable. foxhole's own changes how finding
// IDs are computed (2.0 dropped the origin); an engine's changes what it reports.
const VERSIONED: [string, (report: AuditReport) => string][] = [
  ["foxhole", (report): string => report.meta.foxhole_version],
  ["axe_core", (report): string => report.meta.dependencies.axe_core],
  ["lighthouse", (report): string => report.meta.dependencies.lighthouse],
  ["playwright", (report): string => report.meta.dependencies.playwright],
];

function versionNotes(before: AuditReport, after: AuditReport): string[] {
  return VERSIONED.map(
    ([name, read]) =>
      [name, parseMajorVersion(read(before)), parseMajorVersion(read(after))] as const,
  )
    .filter(
      ([, beforeMajor, afterMajor]) =>
        beforeMajor !== afterMajor && !Number.isNaN(beforeMajor) && !Number.isNaN(afterMajor),
    )
    .map(
      ([name, beforeMajor, afterMajor]) =>
        `${name} major version changed from ${String(beforeMajor)} to ${String(afterMajor)}.`,
    );
}

function computeComparability(
  before: AuditReport,
  after: AuditReport,
): { comparable: boolean; notes: string[] } {
  const notes = [...settingNotes(before, after), ...versionNotes(before, after)];
  return { comparable: notes.length === 0, notes };
}

// Uses first-page metrics for the diff. For multi-page reports this is a simplification;
// a true average across pages is deferred until perf averaging is properly specced.
function firstPageMetrics(report: AuditReport): PerformanceMetrics {
  return report.pages[0]?.metrics ?? emptyMetrics();
}

function snapshotMeta(report: AuditReport): RunMetaSnapshot {
  return {
    foxhole_version: report.meta.foxhole_version,
    audited_at: report.meta.audited_at,
    perf_profile: report.meta.perf_profile,
    dependencies: report.meta.dependencies,
  };
}

function summarizeDiff(
  before: AuditReport,
  after: AuditReport,
  regressionCount: number,
  improvementCount: number,
): string {
  const scoreDelta = after.score - before.score;
  const parts: string[] = [
    `Score changed by ${scoreDelta >= 0 ? "+" : ""}${String(scoreDelta)} points (${String(before.score)} -> ${String(after.score)}).`,
  ];
  if (regressionCount > 0) {
    parts.push(
      `${String(regressionCount)} new ${regressionCount === 1 ? "issue" : "issues"} found.`,
    );
  }
  if (improvementCount > 0) {
    parts.push(
      `${String(improvementCount)} ${improvementCount === 1 ? "issue" : "issues"} resolved.`,
    );
  }
  if (regressionCount === 0 && improvementCount === 0) {
    parts.push("No changes in findings.");
  }
  return parts.join(" ");
}

function diffReports(before: AuditReport, after: AuditReport): RunDiff {
  const skip = new Set([...unrunChecks(before), ...unrunChecks(after)]);
  const beforeFindings = collectFindings(before, skip);
  const afterFindings = collectFindings(after, skip);

  const afterList = afterFindings.values().toArray();
  const regressions = afterList.filter((finding) => !beforeFindings.has(finding.id));
  const unchanged = afterList.filter((finding) => beforeFindings.has(finding.id));
  const improvements = beforeFindings
    .values()
    .filter((finding) => !afterFindings.has(finding.id))
    .toArray();

  const beforeMeta = snapshotMeta(before);
  const afterMeta = snapshotMeta(after);
  const { comparable, notes: comparabilityNotes } = computeComparability(before, after);

  return {
    before_meta: beforeMeta,
    after_meta: afterMeta,
    comparable,
    comparability_notes: comparabilityNotes,
    score_delta: after.score - before.score,
    passed: after.meta.passed,
    regressions,
    improvements,
    unchanged,
    metrics_delta: computeMetricsDelta(firstPageMetrics(before), firstPageMetrics(after)),
    summary: summarizeDiff(before, after, regressions.length, improvements.length),
  };
}

// New findings at least as severe as `floor`, other than those the after run's baseline accepted.
function newFindingsAtOrAbove(diff: RunDiff, floor: Severity): Finding[] {
  return diff.regressions.filter(
    (finding) => !finding.accepted && SEVERITY_RANK[finding.severity] <= SEVERITY_RANK[floor],
  );
}

interface CompareCriteria {
  threshold?: number | undefined;
  failOnNew?: Severity | undefined;
}

// Fails when the score dropped below the threshold, or a new finding is at or above the floor.
function compareVerdict(diff: RunDiff, criteria: CompareCriteria): "pass" | "fail" {
  const belowThreshold = criteria.threshold !== undefined && diff.score_delta < criteria.threshold;
  const newFailure =
    criteria.failOnNew !== undefined && newFindingsAtOrAbove(diff, criteria.failOnNew).length > 0;
  return belowThreshold || newFailure ? "fail" : "pass";
}

export { compareVerdict, diffReports };
