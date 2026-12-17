import path from "node:path";

import { describe, expect, it } from "vitest";

import { buildAuditReport } from "../../src/audit/index.js";
import type { AuditReport, CheckCategory, PageAction } from "../../src/types/index.js";

const fixtureBuild = path.resolve(import.meta.dirname, "..", "fixtures", "static");

function auditTabs(
  checks: CheckCategory[],
  actions: Record<string, PageAction[]>,
): Promise<AuditReport> {
  return buildAuditReport({
    urls: ["/tabs.html"],
    build: fixtureBuild,
    checks,
    quiet: true,
    throttling: "none",
    inputMode: "build",
    concurrency: 1,
    perfRuns: 1,
    sourceMaps: "auto",
    sandbox: true,
    actions,
  });
}

function hasImageAlt(report: AuditReport): boolean {
  return report.pages[0]?.findings.some((finding) => finding.rule_id === "a11y/image-alt") ?? false;
}

const OPEN_GALLERY: PageAction[] = [
  { action: "fill", selector: "#search", value: "cats" },
  { action: "click", selector: "#show" },
  { action: "wait", selector: "#panel img" },
];

describe("config page actions in a real browser", () => {
  it("audits the state the actions leave the page in", async () => {
    const before = await auditTabs(["a11y"], {});
    const after = await auditTabs(["a11y"], { "/tabs.html": OPEN_GALLERY });

    expect(hasImageAlt(before)).toBe(false);
    expect(hasImageAlt(after)).toBe(true);
  });

  it("skips perf with the reason on a page with actions, since Lighthouse loads it afresh", async () => {
    const report = await auditTabs(["a11y", "perf"], { "/tabs.html": OPEN_GALLERY });
    const perf = report.pages[0]?.categories.find((category) => category.category === "perf");

    expect(report.pages[0]?.status).toBe("ok");
    expect(perf?.status).toBe("skipped");
    expect(perf?.error?.message).toContain("actions");
  });

  it("errors the page when an action's selector never appears", async () => {
    const report = await auditTabs(["a11y"], {
      "/tabs.html": [{ action: "click", selector: "#missing" }],
    });

    expect(report.pages[0]?.status).toBe("errored");
    expect(report.pages[0]?.error?.message).toContain("#missing");
  });
});
