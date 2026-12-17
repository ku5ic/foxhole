import type { CheckCategory, Effort, Severity } from "../types/index.js";

type CatalogSource = "axe" | "lighthouse" | "semantic" | "bundle";

// A leaf module, so each sub-catalog can type its records without importing index.ts.
interface CatalogEntry<TSource extends CatalogSource = CatalogSource> {
  rule_id: string;
  source: TSource;
  vendor_rule_id: string | null;
  category: CheckCategory;
  default_severity: Severity;
  default_effort: Effort;
  wcag: string | null;
  title_template: string;
  description_template: string;
  recommendation: string;
}

export type { CatalogEntry };
