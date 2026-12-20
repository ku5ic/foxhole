import type { CategorySummary } from "../types/index.js";

// A check the run asked for. A skipped one with a message was asked for and skipped on that page,
// with the reason; one without was never asked for, and renderers leave it out.
function wasRequested(category: CategorySummary): boolean {
  return category.status !== "skipped" || category.error !== null;
}

export { wasRequested };
