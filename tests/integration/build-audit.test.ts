import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import type { AuditReport } from "../../src/types/index.js";
import { auditReportSchema } from "../../src/types/schema.js";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const binary = path.join(repoRoot, "bin", "foxhole.js");
const fixtureBuild = path.join(repoRoot, "tests", "fixtures", "static");

async function auditBuildPage(page: string, checks: string): Promise<AuditReport> {
  const { stdout } = await execFileAsync(process.execPath, [
    binary,
    "run",
    "--build",
    fixtureBuild,
    "--urls",
    page,
    "--checks",
    checks,
    "--output",
    "json",
    "--threshold",
    "0",
    "--quiet",
  ]);
  return auditReportSchema.parse(JSON.parse(stdout));
}

describe("foxhole run --build", () => {
  it("audits a static fixture page in a real browser", async () => {
    const report = await auditBuildPage("/index.html", "a11y,semantic");

    expect(report.pages).toHaveLength(1);
    expect(report.pages[0]?.status).toBe("ok");
    expect(report.meta.input_mode).toBe("build");
  });

  it("runs axe on a page whose CSP forbids scripts", async () => {
    const report = await auditBuildPage("/strict-csp.html", "a11y");

    const page = report.pages[0];
    expect(page?.categories.find((c) => c.category === "a11y")?.status).toBe("ok");
    expect(page?.findings.map((f) => f.rule_id)).toContain("a11y/image-alt");
  });

  it("matches a label to an input whose id contains a quote", async () => {
    const report = await auditBuildPage("/quoted-id.html", "semantic");

    const page = report.pages[0];
    expect(page?.categories.find((c) => c.category === "semantic")?.status).toBe("ok");
    expect(page?.findings.map((f) => f.rule_id)).not.toContain("semantic/input-no-label");
  });
});
