import fs from "node:fs/promises";

import { renderGithubAnnotations } from "../report/github.js";
import { renderMarkdownSummary } from "../report/markdown.js";
import type { AuditReport } from "../types/index.js";

// GitHub Actions sets GITHUB_ACTIONS=true and names the job summary file in GITHUB_STEP_SUMMARY.
async function writeGithubOutputs(report: AuditReport): Promise<void> {
  if (process.env["GITHUB_ACTIONS"] !== "true") return;
  // The runner parses workflow commands on stderr too, so stdout carries only the report.
  process.stderr.write(renderGithubAnnotations(report));
  const summaryPath = process.env["GITHUB_STEP_SUMMARY"];
  if (summaryPath !== undefined && summaryPath !== "")
    await fs.appendFile(summaryPath, `${renderMarkdownSummary(report)}\n`, "utf8");
}

export { writeGithubOutputs };
