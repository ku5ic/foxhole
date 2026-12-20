import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import type { AuditReport } from "../../src/types/index.js";
import { z } from "zod";

import { auditReportSchema } from "../../src/types/schema.js";
import { hasImageAlt } from "../helpers/reports.js";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const binary = path.join(repoRoot, "bin", "foxhole.js");
const fixtureBuild = path.join(repoRoot, "tests", "fixtures", "static");

// CI runs this suite inside GitHub Actions; a test opts in to its annotations through env.
async function runBuildAudit(
  page: string,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(
    process.execPath,
    [
      binary,
      "run",
      "--build",
      fixtureBuild,
      "--urls",
      page,
      "--threshold",
      "0",
      "--quiet",
      ...args,
    ],
    { env: { ...process.env, GITHUB_ACTIONS: "", ...env } },
  );
}

async function auditBuildPage(
  page: string,
  checks: string,
  extraArgs: string[] = [],
): Promise<AuditReport> {
  const { stdout } = await runBuildAudit(page, [
    "--checks",
    checks,
    "--output",
    "json",
    ...extraArgs,
  ]);
  return auditReportSchema.parse(JSON.parse(stdout));
}

const failedRunSchema = z.object({ stdout: z.string() });

// The SARIF fields the CI-format test reads.
const sarifResultSchema = z.object({ ruleId: z.string() });
const sarifRunSchema = z.object({ results: z.array(sarifResultSchema) });
const sarifSchema = z.object({ version: z.string(), runs: z.array(sarifRunSchema) });

// A run that exits 2 still prints its report; execFile rejects with stdout on the error.
async function auditErroredBuildPage(
  page: string,
  checks: string,
  extraArgs: string[],
): Promise<AuditReport> {
  try {
    return await auditBuildPage(page, checks, extraArgs);
  } catch (error) {
    const { stdout } = failedRunSchema.parse(error);
    return auditReportSchema.parse(JSON.parse(stdout));
  }
}

function findingIds(report: AuditReport): string[] {
  return report.pages.flatMap((page) => page.findings.map((finding) => finding.id));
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

  it("gives the same findings the same IDs across runs on different ports", async () => {
    const first = await auditBuildPage("/strict-csp.html", "a11y,semantic");
    const second = await auditBuildPage("/strict-csp.html", "a11y,semantic");

    expect(first.pages[0]?.url).not.toBe(second.pages[0]?.url);
    expect(findingIds(first).length).toBeGreaterThan(0);
    expect(findingIds(second)).toEqual(findingIds(first));
  });

  it("audits content that renders late only when --wait-for names it", async () => {
    const withoutWait = await auditBuildPage("/delayed.html", "a11y");
    const withWait = await auditBuildPage("/delayed.html", "a11y", ["--wait-for", "#late"]);

    expect(hasImageAlt(withoutWait)).toBe(false);
    expect(hasImageAlt(withWait)).toBe(true);
  });

  it("errors a page whose --wait-for selector never appears within --wait-timeout", async () => {
    const report = await auditErroredBuildPage("/index.html", "a11y", [
      "--wait-for",
      "#never",
      "--wait-timeout",
      "1000",
    ]);

    expect(report.pages[0]?.status).toBe("errored");
    expect(report.pages[0]?.error?.message).toContain("#never");
  });

  it("records --perf-runs in the report", async () => {
    const report = await auditBuildPage("/index.html", "perf", ["--perf-runs", "3"]);

    expect(report.meta.perf_runs).toBe(3);
    expect(report.pages[0]?.categories.find((c) => c.category === "perf")?.status).toBe("ok");
  });

  it("matches a label to an input whose id contains a quote", async () => {
    const report = await auditBuildPage("/quoted-id.html", "semantic");

    const page = report.pages[0];
    expect(page?.categories.find((c) => c.category === "semantic")?.status).toBe("ok");
    expect(page?.findings.map((f) => f.rule_id)).not.toContain("semantic/input-no-label");
  });

  it("prints SARIF on stdout, annotations on stderr and a job summary in GitHub Actions", async () => {
    const summaryDir = await fs.mkdtemp(path.join(os.tmpdir(), "foxhole-summary-"));
    const summaryPath = path.join(summaryDir, "summary.md");

    const { stdout, stderr } = await runBuildAudit(
      "/multiple-h1.html",
      ["--checks", "semantic", "--output", "sarif"],
      { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summaryPath },
    );

    const sarif = sarifSchema.parse(JSON.parse(stdout));
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs[0]?.results.map((result) => result.ruleId)).toContain("semantic/multiple-h1");
    expect(stderr).toMatch(/^::(error|warning|notice) title=.*semantic\/multiple-h1 on 1 page/m);
    await expect(fs.readFile(summaryPath, "utf8")).resolves.toContain("# Foxhole Audit Report");
    await fs.rm(summaryDir, { recursive: true });
  });

  it("prints JUnit XML with one test case per check", async () => {
    const { stdout } = await runBuildAudit("/multiple-h1.html", [
      "--checks",
      "semantic",
      "--output",
      "junit",
    ]);

    expect(stdout).toContain('<testsuites name="foxhole" tests="1" failures="1" errors="0"');
    expect(stdout).toContain('name="Semantic HTML"');
  });
});

describe("foxhole run --build with framework dev metadata", () => {
  const sourceDir = path.join(repoRoot, "tests", "fixtures", "framework");

  it.each([
    [
      "Svelte",
      "/svelte.html",
      "App.svelte",
      5,
      1,
      ["", '<img src="/hero.png" />', "<p>Hello {name}</p>"],
    ],
    [
      "Vue",
      "/vue.html",
      "App.vue",
      2,
      8,
      ["<template>", '  <img id="hero" src="/hero.png" />', "  <p>Hello</p>"],
    ],
    [
      "React 18",
      "/react.html",
      "App.jsx",
      2,
      10,
      ["export function App() {", '  return <img src="/hero.png" />;', "}"],
    ],
  ])(
    "points a %s finding at its source line",
    async (_framework, page, file, line, column, snippet) => {
      const report = await auditBuildPage(page, "semantic");

      const finding = report.pages[0]?.findings.find((f) => f.rule_id === "semantic/img-no-alt");
      expect(finding?.source).toEqual({
        file: path.join(sourceDir, file),
        line,
        column,
        snippet: snippet.join("\n"),
      });
    },
  );

  it("gives no source with --source-maps off", async () => {
    const report = await auditBuildPage("/svelte.html", "semantic", ["--source-maps", "off"]);

    const findings = report.pages[0]?.findings ?? [];
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.source === null)).toBe(true);
  });
});
