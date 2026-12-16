import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cacheReport, loadReport } from "../../src/audit/report-store.js";
import { ConfigError } from "../../src/errors.js";
import { emptyReport } from "../helpers/reports.js";

let workDir: string;

beforeEach(async () => {
  const created = await fs.mkdtemp(path.join(os.tmpdir(), "foxhole-store-"));
  workDir = await fs.realpath(created);
  vi.spyOn(process, "cwd").mockReturnValue(workDir);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(workDir, { recursive: true, force: true });
});

describe("report store", () => {
  it("returns a cached report by its id", async () => {
    const report = emptyReport();
    const reportId = cacheReport(report);

    await expect(loadReport({ report_id: reportId }, "report")).resolves.toBe(report);
  });

  it("forgets the oldest report past twenty", async () => {
    const first = cacheReport(emptyReport());
    for (let index = 0; index < 20; index++) cacheReport(emptyReport());

    await expect(loadReport({ report_id: first }, "report")).rejects.toThrow(ConfigError);
  });

  it("reads a report file inside the working directory", async () => {
    await fs.writeFile(path.join(workDir, "audit.json"), JSON.stringify(emptyReport()));

    const report = await loadReport({ report_path: "audit.json" }, "report");

    expect(report.version).toBe(1);
  });

  it.each([
    ["outside the working directory", { report_path: "../audit.json" }],
    ["by an unknown id", { report_id: "no-such-report" }],
    ["by both id and path", { report_id: "x", report_path: "audit.json" }],
    ["by neither id nor path", {}],
  ])("refuses a report named %s", async (_case, reference) => {
    await expect(loadReport(reference, "report")).rejects.toThrow(ConfigError);
  });
});
