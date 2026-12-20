import lighthouse, { defaultConfig } from "lighthouse";
import { computeMedianRun, filterToValidRuns } from "lighthouse/core/lib/median-run.js";
import { z } from "zod";

import { RunnerError } from "../errors.js";
import { catalog, catalogText } from "../catalog/index.js";
import type { CatalogText } from "../catalog/index.js";
import { dropAbsentManifest } from "./agent-manifest.js";
import { buildTextFingerprint } from "./finding-id.js";
import { describeAuditDetails } from "./lighthouse-detail.js";
import { makeFinding } from "./make-finding.js";
import { parseEngineOutput } from "./parse-output.js";
import type { CatalogEntry } from "../catalog/entry.js";
import type {
  CheckCategory,
  Finding,
  PerformanceMetrics,
  Severity,
  ThrottlingPreset,
} from "../types/index.js";

// The checks Lighthouse answers, from one run when both are requested.
type LighthouseCheck = Extract<CheckCategory, "perf" | "agentic">;

// An audit Lighthouse could not run, which has no score to pass or fail on.
interface AuditError {
  rule_id: string;
  message: string;
}

interface LighthouseRunnerResult {
  metrics: PerformanceMetrics;
  findings: Finding[];
  agenticFindings: Finding[];
  agenticErrors: AuditError[];
}

// The Lighthouse categories each check needs. perf reads accessibility for its score alone.
const CHECK_CATEGORIES: Record<LighthouseCheck, string[]> = {
  perf: ["performance", "accessibility"],
  agentic: ["agentic-browsing"],
};

// Throttling values sourced from lighthouse/core/config/constants.js at lighthouse@13.1.0.
// desktopDense4G: 40ms RTT, 10 Mbps, 1x CPU -- desktop conditions, light simulation.
const DESKTOP_THROTTLING = {
  rttMs: 40,
  throughputKbps: 10_240,
  cpuSlowdownMultiplier: 1,
  requestLatencyMs: 0,
  downloadThroughputKbps: 0,
  uploadThroughputKbps: 0,
};
// mobileSlow4G: 150ms RTT, 1.6 Mbps, 4x CPU -- matches PageSpeed Insights default.
const MOBILE_THROTTLING = {
  rttMs: 150,
  throughputKbps: 1638.4,
  requestLatencyMs: 562.5,
  downloadThroughputKbps: 1474.56,
  uploadThroughputKbps: 675,
  cpuSlowdownMultiplier: 4,
};
// "provided" preset passes zero throttling; the runner reports observed conditions as-is.
const NO_THROTTLING = {
  rttMs: 0,
  throughputKbps: 0,
  cpuSlowdownMultiplier: 1,
  requestLatencyMs: 0,
  downloadThroughputKbps: 0,
  uploadThroughputKbps: 0,
};

// Screen emulation values from lighthouse/core/config/constants.js screenEmulationMetrics.
const DESKTOP_SCREEN = {
  mobile: false,
  width: 1350,
  height: 940,
  deviceScaleFactor: 1,
  disabled: false,
};
const MOBILE_SCREEN = {
  mobile: true,
  width: 412,
  height: 823,
  deviceScaleFactor: 1.75,
  disabled: false,
};

const lighthouseAuditEntrySchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  score: z.number().nullable(),
  scoreDisplayMode: z.string().optional(),
  displayValue: z.string().optional(),
  numericValue: z.number().optional(),
  // Estimated savings by metric acronym, in ms, or CLS units for CLS.
  metricSavings: z.record(z.string(), z.number().optional()).optional(),
  details: z.unknown().optional(),
  // Why the audit failed, when it has no details to list.
  explanation: z.string().optional(),
  // Why Lighthouse could not run the audit, in scoreDisplayMode "error".
  errorMessage: z.string().optional(),
});

const lighthouseAuditRefSchema = z.object({ id: z.string(), weight: z.number().optional() });

const lighthouseCategoryEntrySchema = z.object({
  score: z.number().nullable(),
  auditRefs: z.array(lighthouseAuditRefSchema),
});

type LighthouseAudit = z.infer<typeof lighthouseAuditEntrySchema>;
type LighthouseCategory = z.infer<typeof lighthouseCategoryEntrySchema>;

const lighthouseLhrPartsSchema = z.object({
  audits: z.record(z.string(), lighthouseAuditEntrySchema),
  categories: z.record(z.string(), lighthouseCategoryEntrySchema),
  runtimeError: z.object({ code: z.string(), message: z.string() }).optional(),
});

function parseLighthouseResults(lhr: unknown): {
  audits: Record<string, LighthouseAudit>;
  categories: Record<string, LighthouseCategory>;
} {
  const { audits, categories, runtimeError } = parseEngineOutput(
    lighthouseLhrPartsSchema,
    lhr,
    "Lighthouse result",
  );
  // A failed load still yields audits, scored against an error page.
  if (runtimeError) {
    throw new RunnerError(`Lighthouse runtime error ${runtimeError.code}: ${runtimeError.message}`);
  }
  return { audits, categories };
}

interface LighthousePresetSettings {
  formFactor: "desktop" | "mobile";
  throttlingMethod: "simulate" | "provided";
  throttling: typeof DESKTOP_THROTTLING;
  screenEmulation: typeof DESKTOP_SCREEN | typeof MOBILE_SCREEN;
}

// Maps a ThrottlingPreset to the Lighthouse flags fields that control form factor and throttling.
function buildLighthouseConfig(preset: ThrottlingPreset): LighthousePresetSettings {
  switch (preset) {
    case "desktop": {
      return {
        formFactor: "desktop",
        throttlingMethod: "simulate",
        throttling: DESKTOP_THROTTLING,
        screenEmulation: DESKTOP_SCREEN,
      };
    }
    case "mobile": {
      return {
        formFactor: "mobile",
        throttlingMethod: "simulate",
        throttling: MOBILE_THROTTLING,
        screenEmulation: MOBILE_SCREEN,
      };
    }
    case "none": {
      // "provided" tells Lighthouse to treat observed timings as real -- no simulated CPU or network slowdown.
      return {
        formFactor: "desktop",
        throttlingMethod: "provided",
        throttling: NO_THROTTLING,
        screenEmulation: DESKTOP_SCREEN,
      };
    }
  }
}

function auditValue(audits: Record<string, LighthouseAudit>, id: string): number | null {
  return audits[id]?.numericValue ?? null;
}

function categoryPercent(
  categories: Record<string, { score: number | null }>,
  id: string,
): number | null {
  const score = categories[id]?.score;
  return score === undefined || score === null ? null : Math.round(score * 100);
}

function extractMetrics(
  audits: Record<string, LighthouseAudit>,
  categories: Record<string, { score: number | null }>,
): PerformanceMetrics {
  return {
    lcp: auditValue(audits, "largest-contentful-paint"),
    fid: auditValue(audits, "max-potential-fid"),
    cls: auditValue(audits, "cumulative-layout-shift"),
    fcp: auditValue(audits, "first-contentful-paint"),
    ttfb: auditValue(audits, "server-response-time"),
    tbt: auditValue(audits, "total-blocking-time"),
    performance_score: categoryPercent(categories, "performance"),
    accessibility_score: categoryPercent(categories, "accessibility"),
    bundle_size: null,
    framework_bundle_size: null,
  };
}

// How much an audit moves the performance score. In Lighthouse 13's default config LCP, CLS
// and TBT weigh 25 or more, FCP and Speed Index 10, and every insight and diagnostic 0.
const CRITICAL_WEIGHT = 25;

function severityFromWeight(weight: number): Severity {
  if (weight >= CRITICAL_WEIGHT) return "critical";
  return weight > 0 ? "major" : "minor";
}

// Lighthouse descriptions end with a Markdown "Learn more" link to the audit's docs.
const DOCS_LINK = /\]\((https:\/\/[^)\s]+)\)/;

function docsLink(audit: LighthouseAudit): string | null {
  return DOCS_LINK.exec(audit.description)?.[1] ?? null;
}

function missRecommendation(audit: LighthouseAudit): string {
  const docsUrl = docsLink(audit);
  return docsUrl === null
    ? `Review this audit in the Lighthouse documentation: ${audit.id}`
    : `See the Lighthouse documentation for ${audit.id}: ${docsUrl}`;
}

// Catalog text when the audit is catalogued, else Lighthouse's own text, a severity from the
// audit's weight in the performance score, and a link to its docs.
function describeAudit(
  audit: LighthouseAudit,
  entry: CatalogEntry | undefined,
  weight: number,
): CatalogText {
  if (entry) return catalogText(entry);
  return {
    severity: severityFromWeight(weight),
    effort: "medium",
    title: audit.title,
    description: audit.description,
    recommendation: missRecommendation(audit),
  };
}

// Lighthouse marks a binary or numeric audit passed at 0.9; a metricSavings audit scores
// 0, 0.5, or 1 and fails below 1 (lighthouse/core/audits/audit.js _normalizeAuditScore).
const PASSING_SCORE = new Map([
  ["binary", 0.9],
  ["numeric", 0.9],
  ["metricSavings", 1],
]);

// The audits that score the metrics metricSavings names. A lab run has no INP, so TBT stands in.
const METRIC_AUDITS = {
  FCP: "first-contentful-paint",
  LCP: "largest-contentful-paint",
  CLS: "cumulative-layout-shift",
  TBT: "total-blocking-time",
  INP: "total-blocking-time",
};
const PASSING_METRIC_SCORE = 0.9;

function failingMetrics(audits: Record<string, LighthouseAudit>): string[] {
  return Object.entries(METRIC_AUDITS)
    .filter(([, auditId]) => (audits[auditId]?.score ?? 0) < PASSING_METRIC_SCORE)
    .map(([metric]) => metric);
}

// Without simulated throttling Lighthouse estimates 0 even for megabytes of unused code, so zero
// savings count as harmless only while the metrics they would improve already pass.
function savesNothing(audit: LighthouseAudit, failing: readonly string[]): boolean {
  const savings = Object.entries(audit.metricSavings ?? {});
  return (
    savings.length > 0 &&
    savings.every(([metric, saved = 0]) => saved === 0 && !failing.includes(metric))
  );
}

// notApplicable, informative, and manual audits carry no pass/fail score, so never fail (ADR 2).
function isFailed({ score, scoreDisplayMode = "" }: LighthouseAudit): boolean {
  const passingScore = PASSING_SCORE.get(scoreDisplayMode);
  return passingScore !== undefined && (score === null || score < passingScore);
}

function binaryDisplayValue({
  scoreDisplayMode,
  displayValue,
}: LighthouseAudit): string | undefined {
  return scoreDisplayMode === "binary" ? displayValue : undefined;
}

// Numeric and savings displayValues change every run ("480 ms" vs "560 ms"), and agentic ones
// name an HTTP status, so they fingerprint on the stable title.
function fingerprintDetail(audit: LighthouseAudit, check: LighthouseCheck): string {
  return (check === "perf" ? binaryDisplayValue(audit) : undefined) ?? audit.title;
}

interface AuditContext {
  check?: LighthouseCheck;
  // The audit's weight in its category's score.
  weight?: number | undefined;
  // The metrics this page fails, by acronym.
  failing?: readonly string[];
}

function mapLighthouseAuditToFinding(
  audit: LighthouseAudit,
  pageUrl: string,
  { check = "perf", weight = 0, failing = [] }: AuditContext = {},
): Finding | null {
  if (!isFailed(audit)) return null;

  const ruleId = `${check}/${audit.id}`;
  const { severity, effort, title, description, recommendation } = describeAudit(
    audit,
    catalog[ruleId],
    weight,
  );

  const textFingerprint = buildTextFingerprint({
    ruleId: audit.id,
    detail: fingerprintDetail(audit, check),
  });
  return makeFinding({
    category: check,
    ruleId,
    pageUrl,
    severity: savesNothing(audit, failing) ? "minor" : severity,
    effort,
    title,
    description,
    recommendation,
    textFingerprint,
    docsUrl: docsLink(audit),
    detail: describeAuditDetails(audit.details, audit.explanation ?? binaryDisplayValue(audit)),
  });
}

type ParsedLighthouseResult = ReturnType<typeof parseLighthouseResults>;

interface MedianRunInput {
  index: number;
  audits: Record<string, { numericValue?: number }>;
}

interface LighthouseRunSettings {
  checks: readonly LighthouseCheck[];
  throttling: ThrottlingPreset;
  // Runs per page; the median run is reported.
  runCount: number;
  extraHeaders: Record<string, string>;
}

async function runLighthouseOnce(
  pageUrl: string,
  port: number,
  { checks, throttling, extraHeaders }: LighthouseRunSettings,
): Promise<ParsedLighthouseResult> {
  const result = await lighthouse(pageUrl, {
    port,
    output: "json",
    logLevel: "error",
    ...buildLighthouseConfig(throttling),
    onlyCategories: checks.flatMap((check) => CHECK_CATEGORIES[check]),
    // Lighthouse sends these to every host the page loads from; it has no per-origin option.
    ...(Object.keys(extraHeaders).length > 0 && { extraHeaders }),
  });
  if (!result?.lhr) {
    throw new RunnerError("Lighthouse returned no results");
  }
  const { audits, categories } = parseLighthouseResults(result.lhr);
  return { audits: dropAbsentManifest(audits, result.artifacts), categories };
}

// Lighthouse's median helpers type numericValue as `number`, never present-but-undefined, so
// they get each run's timings with undefined values dropped, tagged with the run's index.
function runTimings(run: ParsedLighthouseResult, index: number): MedianRunInput {
  const audits = Object.fromEntries(
    Object.entries(run.audits).map(([id, audit]) => [
      id,
      audit.numericValue === undefined ? {} : { numericValue: audit.numericValue },
    ]),
  );
  return { index, audits };
}

// Lighthouse's own pick, the run closest to the median FCP and TTI, which lhci reports too.
function medianRun(runs: ParsedLighthouseResult[]): ParsedLighthouseResult {
  const [onlyRun] = runs;
  if (onlyRun !== undefined && runs.length === 1) return onlyRun;
  const { index } = computeMedianRun(
    filterToValidRuns(runs.map((run, index) => runTimings(run, index))),
  );
  const picked = runs[index];
  if (picked === undefined) throw new RunnerError("Lighthouse returned no valid run");
  return picked;
}

// Layout shift is in both categories and is reported once, by perf.
const PERF_ONLY_AUDIT = "cumulative-layout-shift";

// The failed audits one Lighthouse category lists. No caller maps the accessibility category,
// because axe-core owns a11y (ADR 2).
function categoryFindings(
  { audits, categories }: ParsedLighthouseResult,
  categoryId: string,
  check: LighthouseCheck,
  pageUrl: string,
): Finding[] {
  const failing = failingMetrics(audits);
  const auditRefs = categories[categoryId]?.auditRefs ?? [];
  return auditRefs.flatMap(({ id, weight }) => {
    const audit = audits[id];
    return audit === undefined || (check === "agentic" && id === PERF_ONLY_AUDIT)
      ? []
      : (mapLighthouseAuditToFinding(audit, pageUrl, { check, weight, failing }) ?? []);
  });
}

// Only the audits the agentic check reports, which are the ones with a catalog entry.
function agenticErrors({ audits }: ParsedLighthouseResult): AuditError[] {
  return Object.values(audits)
    .filter((audit) => audit.scoreDisplayMode === "error")
    .map(({ id, errorMessage = "unknown error" }) => ({
      rule_id: `agentic/${id}`,
      message: errorMessage,
    }))
    .filter(({ rule_id }) => catalog[rule_id] !== undefined);
}

async function runLighthouse(
  pageUrl: string,
  port: number,
  settings: LighthouseRunSettings,
): Promise<LighthouseRunnerResult> {
  try {
    const runs: ParsedLighthouseResult[] = [];
    // One at a time: concurrent Lighthouse runs in one process clash (see the runner queue).
    for (let run = 0; run < settings.runCount; run++) {
      runs.push(await runLighthouseOnce(pageUrl, port, settings));
    }
    const run = medianRun(runs);
    return {
      metrics: extractMetrics(run.audits, run.categories),
      findings: categoryFindings(run, "performance", "perf", pageUrl),
      agenticFindings: categoryFindings(run, "agentic-browsing", "agentic", pageUrl),
      agenticErrors: agenticErrors(run),
    };
  } catch (cause) {
    if (cause instanceof RunnerError) throw cause;
    throw new RunnerError("Failed to run Lighthouse audit", cause);
  }
}

// Audit IDs the installed Lighthouse lists under a category.
function lighthouseAuditIds(categoryId: string): Set<string> {
  const auditRefs = defaultConfig.categories?.[categoryId]?.auditRefs ?? [];
  return new Set(auditRefs.map((ref) => ref.id));
}

export { runLighthouse };
export type { LighthouseCheck, LighthouseRunnerResult };
/**
@internal
*/
export {
  failingMetrics,
  mapLighthouseAuditToFinding,
  parseLighthouseResults,
  extractMetrics,
  buildLighthouseConfig,
  lighthouseAuditIds,
};
/**
@internal
*/
export type { LighthouseAudit };
