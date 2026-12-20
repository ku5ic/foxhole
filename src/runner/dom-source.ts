import { sourceCandidateSchema } from "../types/schema.js";
import type { SourceCandidate, SourceMapsMode } from "../types/index.js";

// Runs in the audited page. Walks up from an element to the nearest one a framework's dev build
// tagged with its source: Svelte's __svelte_meta.loc (column 0-based), React 18's fiber
// _debugSource (Babel's columnNumber, already 1-based), or Vue's component __file, which has no
// line, so the tagged element's id is kept for src/audit/ to find one. Columns come back 1-based.
// Page scripts own these properties, so a getter that throws gives no location.
const DOM_SOURCE_READER = `(start) => {
  try {
    for (let element = start; element; element = element.parentElement) {
      const svelte = element.__svelte_meta && element.__svelte_meta.loc;
      if (svelte) {
        const column = typeof svelte.column === "number" ? svelte.column + 1 : null;
        return { file: svelte.file, line: svelte.line, column, element_id: null };
      }
      const fiberKey = Object.keys(element).find((key) => key.startsWith("__reactFiber$"));
      const react = fiberKey && element[fiberKey] && element[fiberKey]._debugSource;
      if (react) {
        return {
          file: react.fileName,
          line: react.lineNumber ?? null,
          column: react.columnNumber ?? null,
          element_id: null,
        };
      }
      const component = element.__vueParentComponent;
      const vueFile = component && component.type && component.type.__file;
      if (vueFile) return { file: vueFile, line: null, column: null, element_id: element.id || null };
    }
  } catch {
    return null;
  }
  return null;
}`;

const NO_SOURCE_READER = "() => null";

// The reader a runner puts in its page script; with source maps off it reads nothing.
function domSourceReader(sourceMaps: SourceMapsMode): string {
  return sourceMaps === "off" ? NO_SOURCE_READER : DOM_SOURCE_READER;
}

// A page can set any value on these properties, so a candidate that fails the schema is dropped
// on its own and never fails the check that read it.
function parseSourceCandidate(raw: unknown): SourceCandidate | null {
  const parsed = sourceCandidateSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export { domSourceReader, parseSourceCandidate };
