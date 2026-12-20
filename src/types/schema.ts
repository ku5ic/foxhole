import { z } from "zod";

const severitySchema = z.enum(["critical", "major", "minor"]);
const effortSchema = z.enum(["low", "medium", "high"]);
const checkCategorySchema = z.enum(["perf", "a11y", "semantic", "bundle", "agentic"]);
const categoryStatusSchema = z.enum(["ok", "errored", "skipped"]);
const inputModeSchema = z.enum(["url", "urls", "build", "sitemap"]);
const throttlingPresetSchema = z.enum(["desktop", "mobile", "none"]);
const outputFormatSchema = z.enum(["markdown", "json", "sarif", "junit"]);
const sourceMapsModeSchema = z.enum(["auto", "on", "off"]);

const sourceLocationSchema = z.object({
  file: z.string(),
  line: z.number().int(),
  column: z.number().int(),
  snippet: z.string().nullable(),
});

// Where a runner read an element's source from a framework's dev metadata, before src/audit/
// verifies it. It comes from the audited page, so every field is bounded. A Vue candidate has no
// line; its element id stands in for one. Never part of a report.
const sourceCandidateSchema = z.object({
  file: z.string().min(1).max(1024),
  line: z.number().int().positive().nullable(),
  column: z.number().int().positive().nullable(),
  element_id: z.string().max(256).nullable(),
});

const findingSchema = z.object({
  id: z.string(),
  category: checkCategorySchema,
  severity: severitySchema,
  effort: effortSchema,
  rule_id: z.string(),
  title: z.string(),
  description: z.string(),
  recommendation: z.string(),
  selector: z.string().nullable(),
  wcag: z.string().nullable(),
  impact: z.string().nullable(),
  source: sourceLocationSchema.nullable(),
  kind: z.enum(["framework", "application"]).nullable(),
  url: z.string(),
  accepted: z.boolean().optional().default(false),
  // Reports written before 2.0 have neither; reading one must still work, for compare.
  docs_url: z.string().nullable().optional().default(null),
  detail: z.string().nullable().optional().default(null),
});

const fixSchema = z.object({
  rank: z.number().int(),
  finding_ids: z.array(z.string()),
  rule_id: z.string(),
  title: z.string(),
  description: z.string(),
  // 1.x reports have no fix recommendation; reading one must still work, for compare.
  recommendation: z.string().optional().default(""),
  effort: effortSchema,
  severity: severitySchema,
  category: checkCategorySchema,
  pages_affected: z.array(z.string()),
  docs_url: z.string().nullable().optional().default(null),
});

const categorySummarySchema = z.object({
  category: checkCategorySchema,
  status: categoryStatusSchema,
  error: z.object({ message: z.string() }).nullable(),
  score: z.number().int(),
  findings_count: z.number().int(),
  critical_count: z.number().int(),
  major_count: z.number().int(),
  minor_count: z.number().int(),
});

const performanceMetricsSchema = z.object({
  lcp: z.number().nullable(),
  fid: z.number().nullable(),
  cls: z.number().nullable(),
  fcp: z.number().nullable(),
  ttfb: z.number().nullable(),
  tbt: z.number().nullable(),
  performance_score: z.number().nullable(),
  accessibility_score: z.number().nullable(),
  bundle_size: z.number().nullable(),
  framework_bundle_size: z.number().nullable(),
});

const pageResultSchema = z
  .object({
    url: z.string(),
    status: z.enum(["ok", "errored"]),
    error: z.object({ message: z.string() }).nullable(),
    score: z.number().int(),
    categories: z.array(categorySummarySchema),
    findings: z.array(findingSchema),
    metrics: performanceMetricsSchema,
    audited_at: z.string(),
    duration_ms: z.number().int(),
  })
  .strict();

const dependenciesSchema = z.object({
  axe_core: z.string(),
  lighthouse: z.string(),
  playwright: z.string(),
});

const runMetaSchema = z
  .object({
    foxhole_version: z.string(),
    node_version: z.string(),
    platform: z.string(),
    audited_at: z.string(),
    input_mode: inputModeSchema,
    checks_run: z.array(checkCategorySchema),
    page_count: z.number().int(),
    duration_ms: z.number().int(),
    threshold: z.number().nullable(),
    passed: z.boolean(),
    concurrency: z.number().int(),
    perf_runs: z.number().int(),
    perf_profile: throttlingPresetSchema,
    source_maps: sourceMapsModeSchema,
    exclude_framework: z.boolean().optional().default(false),
    run_id: z.string().nullable().optional(),
    project_id: z.string().nullable().optional(),
    commit_sha: z.string().nullable().optional(),
    branch: z.string().nullable().optional(),
    dependencies: dependenciesSchema,
  })
  .strict();

const auditReportSchema = z
  .object({
    version: z.literal(1),
    summary: z.string(),
    score: z.number().int(),
    pages: z.array(pageResultSchema),
    prioritized_fixes: z.array(fixSchema),
    meta: runMetaSchema,
  })
  .strict();

// Snapshot of four RunMeta fields used to describe each side of a diff
const runMetaSnapshotSchema = runMetaSchema.pick({
  foxhole_version: true,
  audited_at: true,
  perf_profile: true,
  dependencies: true,
});

const storageCookieSchema = z.object({
  name: z.string(),
  value: z.string(),
  domain: z.string(),
  path: z.string(),
  expires: z.number(),
  httpOnly: z.boolean(),
  secure: z.boolean(),
  sameSite: z.enum(["Strict", "Lax", "None"]),
});

const localStorageEntrySchema = z.object({ name: z.string(), value: z.string() });

const storageOriginSchema = z.object({
  origin: z.string(),
  localStorage: z.array(localStorageEntrySchema),
});

// A Playwright storage state file, as `browserContext.storageState({ path })` writes it.
const storageStateSchema = z.object({
  cookies: z.array(storageCookieSchema),
  origins: z.array(storageOriginSchema),
});

// A step run on a page after it loads and before checks run, from the config's `actions`.
const pageActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("click"), selector: z.string() }).strict(),
  z.object({ action: z.literal("fill"), selector: z.string(), value: z.string() }).strict(),
  z.object({ action: z.literal("wait"), selector: z.string() }).strict(),
]);

const runDiffSchema = z
  .object({
    before_meta: runMetaSnapshotSchema,
    after_meta: runMetaSnapshotSchema,
    comparable: z.boolean(),
    comparability_notes: z.array(z.string()),
    score_delta: z.number(),
    passed: z.boolean(),
    regressions: z.array(findingSchema),
    improvements: z.array(findingSchema),
    unchanged: z.array(findingSchema),
    metrics_delta: performanceMetricsSchema.partial(),
    summary: z.string(),
  })
  .strict();

export {
  severitySchema,
  effortSchema,
  checkCategorySchema,
  categoryStatusSchema,
  inputModeSchema,
  throttlingPresetSchema,
  outputFormatSchema,
  sourceMapsModeSchema,
  sourceLocationSchema,
  sourceCandidateSchema,
  findingSchema,
  fixSchema,
  categorySummarySchema,
  performanceMetricsSchema,
  pageResultSchema,
  runMetaSchema,
  auditReportSchema,
  runDiffSchema,
  storageStateSchema,
  pageActionSchema,
};
