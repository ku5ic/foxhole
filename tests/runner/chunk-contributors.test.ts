import { TraceMap } from "@jridgewell/trace-mapping";
import type { SourceMapSegment } from "@jridgewell/trace-mapping";
import { describe, expect, it } from "vitest";

import { largestContributors } from "../../src/runner/chunk-contributors.js";

// A decoded map: one segment list per generated line, each [column, source, line, column].
function mapOf(sources: string[], mappings: SourceMapSegment[][]): TraceMap {
  return new TraceMap({ version: 3, names: [], sources, mappings });
}

describe("largestContributors", () => {
  it("sizes each segment up to the next one on its line, the last to the line's end", () => {
    const code = `${"a".repeat(10)}${"b".repeat(20)}\n${"c".repeat(5)}`;
    const map = mapOf(
      ["one.ts", "two.ts"],
      [
        [
          [0, 0, 0, 0],
          [10, 1, 0, 0],
        ],
        [[0, 0, 1, 0]],
      ],
    );

    expect(largestContributors(map, code, 5)).toEqual([
      { module: "two.ts", bytes: 20 },
      { module: "one.ts", bytes: 15 },
    ]);
  });

  it("counts UTF-8 bytes, not characters", () => {
    const map = mapOf(["one.ts"], [[[0, 0, 0, 0]]]);

    expect(largestContributors(map, "é€", 5)).toEqual([{ module: "one.ts", bytes: 5 }]);
  });

  it("leaves code no segment maps to a source unattributed", () => {
    const code = `${"x".repeat(8)}${"a".repeat(4)}`;
    const map = mapOf(["one.ts"], [[[0], [8, 0, 0, 0]]]);

    expect(largestContributors(map, code, 5)).toEqual([{ module: "one.ts", bytes: 4 }]);
  });

  it("names modules without the bundler scheme or the steps out of the map's folder", () => {
    const sources = [
      "webpack://app/./src/a.ts",
      "webpack:///./src/b.ts",
      "../../node_modules/react/index.js",
      "http://127.0.0.1:4000/src/c.ts",
    ];
    const map = mapOf(sources, [
      [
        [0, 0, 0, 0],
        [1, 1, 0, 0],
        [3, 2, 0, 0],
        [6, 3, 0, 0],
      ],
    ]);

    expect(largestContributors(map, "abbcccdddd", 5)).toEqual([
      { module: "src/c.ts", bytes: 4 },
      { module: "node_modules/react/index.js", bytes: 3 },
      { module: "src/b.ts", bytes: 2 },
      { module: "src/a.ts", bytes: 1 },
    ]);
  });

  it("merges sources that name the same module and keeps only the largest up to the limit", () => {
    const sources = ["./src/a.ts", "src/a.ts", "b.ts", "c.ts"];
    const map = mapOf(sources, [
      [
        [0, 0, 0, 0],
        [2, 1, 0, 0],
        [4, 2, 0, 0],
        [7, 3, 0, 0],
      ],
    ]);

    expect(largestContributors(map, "aaaabbbc", 2)).toEqual([
      { module: "src/a.ts", bytes: 4 },
      { module: "b.ts", bytes: 3 },
    ]);
  });

  it("finds none in code its map does not cover", () => {
    expect(largestContributors(mapOf(["one.ts"], []), "run();", 5)).toEqual([]);
  });
});
