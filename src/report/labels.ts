import type { CheckCategory } from "../types/index.js";

const CATEGORY_LABELS: Record<CheckCategory, string> = {
  perf: "Performance",
  a11y: "Accessibility",
  semantic: "Semantic HTML",
  bundle: "Bundle",
};

export { CATEGORY_LABELS };
