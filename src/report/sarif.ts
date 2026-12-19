import path from "node:path";

import { linkableDocsUrl } from "./docs-url.js";
import { erroredChecks } from "./errored-checks.js";
import { findingLine } from "./labels.js";
import { relativeSourcePath } from "./source-path.js";
import type { AuditReport, Finding, Fix, Severity } from "../types/index.js";

const SARIF_SCHEMA =
  "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";
const INFORMATION_URI = "https://github.com/ku5ic/foxhole";

const SARIF_LEVELS: Record<Severity, "error" | "warning" | "note"> = {
  critical: "error",
  major: "warning",
  minor: "note",
};

interface SarifRule {
  id: string;
  shortDescription: { text: string };
  help: { text: string };
  helpUri?: string;
}

// A URL audit has no source file, so the page URL is the artifact location.
function pageLocation(url: string): { physicalLocation: { artifactLocation: { uri: string } } } {
  return { physicalLocation: { artifactLocation: { uri: url } } };
}

// A finding with a source points at its file and line, relative to %SRCROOT%, the root code
// scanning checks out. Without one, or with a file outside the working directory, it points at
// its page.
function findingLocation(finding: Finding): object {
  const relative = finding.source === null ? null : relativeSourcePath(finding.source.file);
  if (relative === null || finding.source === null) return pageLocation(finding.url);
  return {
    physicalLocation: {
      artifactLocation: {
        uri: relative
          .split(path.sep)
          .map((segment) => encodeURIComponent(segment))
          .join("/"),
        uriBaseId: "%SRCROOT%",
      },
      region: { startLine: finding.source.line, startColumn: finding.source.column },
    },
  };
}

// One rule per rule_id, worded from the report's fix for it when there is one.
function collectRules(findings: Finding[], fixes: Fix[]): SarifRule[] {
  const fixByRule = new Map(fixes.map((fix) => [fix.rule_id, fix]));
  const firstByRule = new Map<string, Finding>();
  for (const finding of findings) {
    if (!firstByRule.has(finding.rule_id)) firstByRule.set(finding.rule_id, finding);
  }
  return firstByRule
    .values()
    .map((finding) => {
      const fix = fixByRule.get(finding.rule_id);
      const helpUri = linkableDocsUrl(fix?.docs_url ?? finding.docs_url);
      return {
        id: finding.rule_id,
        shortDescription: { text: fix?.title ?? finding.title },
        help: { text: fix?.recommendation ?? finding.recommendation },
        ...(helpUri !== null && { helpUri }),
      };
    })
    .toArray();
}

function toResult(finding: Finding, ruleIndex: number): object {
  return {
    ruleId: finding.rule_id,
    ruleIndex,
    level: SARIF_LEVELS[finding.severity],
    message: { text: findingLine(finding) },
    locations: [findingLocation(finding)],
    partialFingerprints: { "foxholeFindingId/v1": finding.id },
    properties: {
      category: finding.category,
      severity: finding.severity,
      effort: finding.effort,
      ...(finding.selector !== null && { selector: finding.selector }),
      ...(finding.wcag !== null && { wcag: finding.wcag }),
    },
  };
}

function erroredCheckNotifications(report: AuditReport): object[] {
  return erroredChecks(report).map((check) => ({
    level: "error",
    message: { text: `${check.label} check errored: ${check.message}` },
    locations: [pageLocation(check.url)],
  }));
}

function renderSarifReport(report: AuditReport): string {
  const findings = report.pages.flatMap((page) => page.findings);
  const rules = collectRules(findings, report.prioritized_fixes);
  const ruleIndex = new Map(rules.map((rule, index) => [rule.id, index]));
  const notifications = erroredCheckNotifications(report);

  const log = {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "foxhole",
            version: report.meta.foxhole_version,
            informationUri: INFORMATION_URI,
            rules,
          },
        },
        invocations: [
          {
            executionSuccessful: notifications.length === 0,
            toolExecutionNotifications: notifications,
          },
        ],
        results: findings.map((finding) => toResult(finding, ruleIndex.get(finding.rule_id) ?? 0)),
      },
    ],
  };
  return JSON.stringify(log, null, 2);
}

export { renderSarifReport };
