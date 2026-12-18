import vm from "node:vm";

import { describe, expect, it } from "vitest";

import { domSourceReader, parseSourceCandidate } from "../../src/runner/dom-source.js";

// The reader runs in the audited page; here it runs on plain objects shaped like the elements it
// reads.
function read(element: object, sourceMaps: "auto" | "off" = "auto"): unknown {
  const reader: unknown = vm.runInNewContext(`(${domSourceReader(sourceMaps)})`);
  if (typeof reader !== "function") throw new TypeError("the reader is not a function");
  const candidate: unknown = Reflect.apply(reader, undefined, [element]);
  return candidate;
}

function svelteElement(line: number, column: number): object {
  return {
    id: "",
    parentElement: null,
    __svelte_meta: { loc: { file: "src/App.svelte", line, column } },
  };
}

describe("domSourceReader", () => {
  it("reads Svelte's location, moving its 0-based column to 1-based", () => {
    expect(read(svelteElement(3, 4))).toEqual({
      file: "src/App.svelte",
      line: 3,
      column: 5,
      element_id: null,
    });
  });

  it("reads React 18's _debugSource from the element's fiber", () => {
    const element = {
      id: "",
      parentElement: null,
      __reactFiber$k3x: {
        _debugSource: { fileName: "/app/src/App.jsx", lineNumber: 7, columnNumber: 5 },
      },
    };

    expect(read(element)).toEqual({
      file: "/app/src/App.jsx",
      line: 7,
      column: 5,
      element_id: null,
    });
  });

  it("reads Vue's component file with the element's id in place of a line", () => {
    const element = {
      id: "save",
      parentElement: null,
      __vueParentComponent: { type: { __file: "/app/src/App.vue" } },
    };

    expect(read(element)).toEqual({
      file: "/app/src/App.vue",
      line: null,
      column: null,
      element_id: "save",
    });
  });

  it("walks up to the nearest element that carries a location", () => {
    const child = { id: "", parentElement: svelteElement(9, 0) };

    expect(read(child)).toMatchObject({ line: 9, column: 1 });
  });

  it("finds none on an element tree no framework tagged", () => {
    expect(read({ id: "", parentElement: { id: "", parentElement: null } })).toBeNull();
  });

  it("finds none when the page's metadata throws", () => {
    const element = { id: "", parentElement: null };
    Object.defineProperty(element, "__svelte_meta", {
      get: (): never => {
        throw new Error("page script");
      },
    });

    expect(read(element)).toBeNull();
  });

  it("reads nothing with source maps off", () => {
    expect(read(svelteElement(3, 4), "off")).toBeNull();
  });
});

describe("parseSourceCandidate", () => {
  const valid = { file: "src/App.svelte", line: 3, column: 5, element_id: null };

  it("keeps a well-formed candidate", () => {
    expect(parseSourceCandidate(valid)).toEqual(valid);
  });

  it.each([
    ["no candidate", null],
    ["a file past 1024 characters", { ...valid, file: "a".repeat(1025) }],
    ["an empty file", { ...valid, file: "" }],
    ["a line below 1", { ...valid, line: 0 }],
    ["a fractional column", { ...valid, column: 1.5 }],
    ["an id past 256 characters", { ...valid, element_id: "i".repeat(257) }],
    ["a line that is a string", { ...valid, line: "3" }],
  ])("drops %s", (_case, raw) => {
    expect(parseSourceCandidate(raw)).toBeNull();
  });
});
