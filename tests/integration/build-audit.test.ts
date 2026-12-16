import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { auditReportSchema } from "../../src/types/schema.js";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const binary = path.join(repoRoot, "bin", "foxhole.js");
const fixtureBuild = path.join(repoRoot, "tests", "fixtures", "static");

describe("foxhole run --build", () => {
  it("audits a static fixture page in a real browser", async () => {
    const { stdout } = await execFileAsync(process.execPath, [
      binary,
      "run",
      "--build",
      fixtureBuild,
      "--urls",
      "/index.html",
      "--checks",
      "a11y,semantic",
      "--output",
      "json",
      "--threshold",
      "0",
      "--quiet",
    ]);

    const report = auditReportSchema.parse(JSON.parse(stdout));
    expect(report.pages).toHaveLength(1);
    expect(report.pages[0]?.status).toBe("ok");
    expect(report.meta.input_mode).toBe("build");
  });
});
