import { axeCatalog } from "./axe.js";
import { bundleCatalog } from "./bundle.js";
import { lighthouseCatalog } from "./lighthouse.js";
import { semanticCatalog } from "./semantic.js";
import type { CatalogEntry } from "./entry.js";

const catalog: Record<string, CatalogEntry> = {
  ...axeCatalog,
  ...lighthouseCatalog,
  ...semanticCatalog,
  ...bundleCatalog,
};

export { catalog };
