import type { CategoryStatus, CategorySummary, CheckCategory } from "../types/index.js";

// A check with no score: one that errored, or one skipped, with why when there is a reason.
function buildUnscoredCategorySummary(
  category: CheckCategory,
  status: Exclude<CategoryStatus, "ok">,
  message: string | null,
): CategorySummary {
  return {
    category,
    status,
    error: message === null ? null : { message },
    score: 0,
    findings_count: 0,
    critical_count: 0,
    major_count: 0,
    minor_count: 0,
  };
}

export { buildUnscoredCategorySummary };
