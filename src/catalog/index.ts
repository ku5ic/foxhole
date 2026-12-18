import { axeCatalog } from "./axe.js";
import { bundleCatalog } from "./bundle.js";
import { lighthouseCatalog } from "./lighthouse.js";
import { semanticCatalog } from "./semantic.js";
import type { CatalogEntry } from "./entry.js";
import type { Finding } from "../types/index.js";

const catalog: Record<string, CatalogEntry> = {
  ...axeCatalog,
  ...lighthouseCatalog,
  ...semanticCatalog,
  ...bundleCatalog,
};

type CatalogText = Pick<
  Finding,
  "severity" | "effort" | "title" | "description" | "recommendation"
>;

// The finding text a catalogued rule gets.
function catalogText(entry: CatalogEntry): CatalogText {
  return {
    severity: entry.default_severity,
    effort: entry.default_effort,
    title: entry.title_template,
    description: entry.description_template,
    recommendation: entry.recommendation,
  };
}

export { catalog, catalogText };
export type { CatalogText };
