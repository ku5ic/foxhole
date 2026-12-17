import type { buildAuditReport } from "../../src/audit/index.js";
import { DEFAULT_WAIT_TIMEOUT_MS } from "../../src/config/defaults.js";
import { createStderrLogger } from "../../src/log.js";
import { emptyMetrics } from "../../src/runner/empty-metrics.js";
import type {
  AuditReport,
  CategorySummary,
  Finding,
  Fix,
  PageResult,
} from "../../src/types/index.js";

// An AuditReport with no pages, for tests that only care what was passed to or returned from
// buildAuditReport.
function emptyReport(passed = true): AuditReport {
  return {
    version: 1,
    summary: "test",
    score: 100,
    pages: [],
    prioritized_fixes: [],
    meta: {
      foxhole_version: "test",
      node_version: "test",
      platform: "test-arm64",
      audited_at: "2026-04-07T00:00:00.000Z",
      input_mode: "url",
      checks_run: [],
      page_count: 0,
      duration_ms: 0,
      threshold: null,
      passed,
      concurrency: 1,
      perf_runs: 1,
      exclude_framework: false,
      perf_profile: "none",
      source_maps: "auto",
      dependencies: { axe_core: "0.0.0", lighthouse: "0.0.0", playwright: "0.0.0" },
    },
  };
}

function okCategory(overrides: Partial<CategorySummary> = {}): CategorySummary {
  return {
    category: "a11y",
    status: "ok",
    error: null,
    score: 92,
    findings_count: 1,
    critical_count: 0,
    major_count: 1,
    minor_count: 0,
    ...overrides,
  };
}

function erroredCategory(
  message: string,
  overrides: Partial<CategorySummary> = {},
): CategorySummary {
  return {
    category: "perf",
    status: "errored",
    error: { message },
    score: 0,
    findings_count: 0,
    critical_count: 0,
    major_count: 0,
    minor_count: 0,
    ...overrides,
  };
}

function skippedCategory(overrides: Partial<CategorySummary> = {}): CategorySummary {
  return {
    category: "perf",
    status: "skipped",
    error: null,
    score: 0,
    findings_count: 0,
    critical_count: 0,
    major_count: 0,
    minor_count: 0,
    ...overrides,
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "abc123",
    category: "a11y",
    severity: "minor",
    effort: "low",
    rule_id: "a11y/test",
    title: "Test finding",
    description: "A test finding.",
    recommendation: "Fix it.",
    selector: null,
    wcag: null,
    impact: null,
    source: null,
    kind: null,
    accepted: false,
    url: "https://example.com",
    ...overrides,
  };
}

// Whether the first page reports the image-alt rule, the fixture pages' known violation.
function hasImageAlt(report: AuditReport): boolean {
  return report.pages[0]?.findings.some((finding) => finding.rule_id === "a11y/image-alt") ?? false;
}

function makePage(categories: CategorySummary[], findings: Finding[] = []): PageResult {
  return {
    url: "https://example.com",
    status: "ok",
    error: null,
    score: 80,
    categories,
    findings,
    metrics: emptyMetrics(),
    audited_at: "2026-04-30T00:00:00.000Z",
    duration_ms: 0,
  };
}

function makeReport(pages: PageResult[]): AuditReport {
  return {
    version: 1,
    summary: "Test summary.",
    score: 80,
    pages,
    prioritized_fixes: [],
    meta: {
      foxhole_version: "test",
      node_version: "test",
      platform: "test-arm64",
      audited_at: "2026-04-30T00:00:00.000Z",
      input_mode: "url",
      checks_run: ["a11y"],
      page_count: 1,
      duration_ms: 0,
      threshold: null,
      passed: true,
      concurrency: 1,
      perf_runs: 1,
      exclude_framework: false,
      perf_profile: "none",
      source_maps: "auto",
      dependencies: { axe_core: "0.0.0", lighthouse: "0.0.0", playwright: "0.0.0" },
    },
  };
}

function makeFix(overrides: Partial<Fix> = {}): Fix {
  return {
    rank: 1,
    finding_ids: ["one"],
    rule_id: "a11y/image-alt",
    title: "Images must have alternative text",
    description: "1 critical accessibility finding that should be addressed.",
    recommendation: "Add an alt attribute.",
    effort: "low",
    severity: "critical",
    category: "a11y",
    pages_affected: ["https://example.com/"],
    ...overrides,
  };
}

// Every audit setting a test does not care about, as a quiet one-page run would resolve it.
const AUDIT_DEFAULTS = {
  log: createStderrLogger({ quiet: true, debug: false }),
  sourceMaps: "auto",
  threshold: undefined,
  throttling: "none",
  concurrency: 1,
  perfRuns: 1,
  excludeFramework: false,
  sandbox: true,
  blockPrivateNetwork: false,
  headers: {},
  storageState: undefined,
  waitFor: undefined,
  waitTimeout: DEFAULT_WAIT_TIMEOUT_MS,
  actions: {},
} satisfies Omit<Parameters<typeof buildAuditReport>[0], "urls" | "inputMode" | "checks">;

export {
  AUDIT_DEFAULTS,
  emptyReport,
  erroredCategory,
  hasImageAlt,
  makeFinding,
  makeFix,
  makePage,
  makeReport,
  okCategory,
  skippedCategory,
};
