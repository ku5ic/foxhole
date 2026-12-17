import type { CheckCategory } from "../types/index.js";

// Checks run in this order whatever order they were requested in, and reports list them so.
const CHECK_ORDER: CheckCategory[] = ["a11y", "perf", "semantic", "bundle"];

export { CHECK_ORDER };
