import type { AuditReport, Finding, PerformanceMetrics, RunDiff, RunMeta } from "../types/index.js";

type RunMetaSnapshot = Pick<
  RunMeta,
  "foxhole_version" | "audited_at" | "perf_profile" | "dependencies"
>;

function collectFindings(report: AuditReport): Map<string, Finding> {
  const map = new Map<string, Finding>();
  for (const page of report.pages) {
    for (const finding of page.findings) {
      map.set(finding.id, finding);
    }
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

function computeComparability(
  before: RunMetaSnapshot,
  after: RunMetaSnapshot,
): { comparable: boolean; notes: string[] } {
  const notes: string[] = [];

  if (before.perf_profile !== after.perf_profile) {
    notes.push(`Perf profile changed from "${before.perf_profile}" to "${after.perf_profile}".`);
  }

  const deps = ["axe_core", "lighthouse", "playwright"] as const;
  for (const dep of deps) {
    const beforeMajor = parseMajorVersion(before.dependencies[dep]);
    const afterMajor = parseMajorVersion(after.dependencies[dep]);
    if (beforeMajor !== afterMajor && !Number.isNaN(beforeMajor) && !Number.isNaN(afterMajor)) {
      notes.push(
        `${dep} major version changed from ${String(beforeMajor)} to ${String(afterMajor)}.`,
      );
    }
  }

  return { comparable: notes.length === 0, notes };
}

const NULL_METRICS: PerformanceMetrics = {
  lcp: null,
  fid: null,
  cls: null,
  fcp: null,
  ttfb: null,
  tbt: null,
  performance_score: null,
  accessibility_score: null,
  bundle_size: null,
  framework_bundle_size: null,
};

// Uses first-page metrics for the diff. For multi-page reports this is a simplification;
// a true average across pages is deferred until perf averaging is properly specced.
function firstPageMetrics(report: AuditReport): PerformanceMetrics {
  return report.pages[0]?.metrics ?? NULL_METRICS;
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
  const beforeFindings = collectFindings(before);
  const afterFindings = collectFindings(after);

  const afterList = afterFindings.values().toArray();
  const regressions = afterList.filter((finding) => !beforeFindings.has(finding.id));
  const unchanged = afterList.filter((finding) => beforeFindings.has(finding.id));
  const improvements = beforeFindings
    .values()
    .filter((finding) => !afterFindings.has(finding.id))
    .toArray();

  const beforeMeta = snapshotMeta(before);
  const afterMeta = snapshotMeta(after);
  const { comparable, notes: comparabilityNotes } = computeComparability(beforeMeta, afterMeta);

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

export { diffReports };
