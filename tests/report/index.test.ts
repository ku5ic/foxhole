import { describe, it, expect } from "vitest";

import { renderReport } from "../../src/report/index.js";
import { makePage, makeReport, okCategory } from "../helpers/reports.js";

describe("renderReport", () => {
  const report = makeReport([makePage([okCategory()])]);

  it.each([
    ["markdown", "# Foxhole Audit Report"],
    ["json", '"version": 1'],
    ["sarif", '"version": "2.1.0"'],
    ["junit", '<testsuites name="foxhole"'],
  ] as const)("renders %s output", (format, marker) => {
    expect(renderReport(report, format)).toContain(marker);
  });
});
