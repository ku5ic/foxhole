import { CATEGORY_LABELS } from "./labels.js";
import type { AuditReport } from "../types/index.js";

interface ErroredCheck {
  url: string;
  label: string;
  message: string;
}

// Every check that errored, page by page, for renderers that report them apart from findings.
function erroredChecks(report: AuditReport): ErroredCheck[] {
  return report.pages.flatMap((page) =>
    page.categories
      .filter((category) => category.status === "errored")
      .map((category) => ({
        url: page.url,
        label: CATEGORY_LABELS[category.category],
        message: category.error?.message ?? "no message",
      })),
  );
}

export { erroredChecks };
