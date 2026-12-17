import { describe, it, expect } from "vitest";

import { renderSarifReport } from "../../src/report/sarif.js";
import {
  erroredCategory,
  makeFinding,
  makeFix,
  makePage,
  makeReport,
  okCategory,
} from "../helpers/reports.js";

interface SarifLog {
  $schema: string;
  version: string;
  runs: {
    tool: {
      driver: {
        name: string;
        version: string;
        rules: { id: string; shortDescription: { text: string }; help: { text: string } }[];
      };
    };
    invocations: {
      executionSuccessful: boolean;
      toolExecutionNotifications: {
        level: string;
        message: { text: string };
        locations: { physicalLocation: { artifactLocation: { uri: string } } }[];
      }[];
    }[];
    results: {
      ruleId: string;
      ruleIndex: number;
      level: string;
      message: { text: string };
      locations: { physicalLocation: { artifactLocation: { uri: string } } }[];
      partialFingerprints: Record<string, string>;
    }[];
  }[];
}

function parseSarif(output: string): SarifLog {
  return JSON.parse(output) as SarifLog;
}

describe("renderSarifReport", () => {
  it("writes the SARIF 2.1.0 log properties code scanning requires", () => {
    const finding = makeFinding({ id: "a11y-image-alt-1", rule_id: "a11y/image-alt" });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const log = parseSarif(renderSarifReport(report));

    expect(log.version).toBe("2.1.0");
    expect(log.$schema).toBe(
      "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
    );
    expect(log.runs).toHaveLength(1);
    expect(log.runs[0]?.tool.driver.name).toBe("foxhole");
    expect(log.runs[0]?.tool.driver.version).toBe("test");
  });

  it("reports each finding at its page URL with a stable fingerprint", () => {
    const finding = makeFinding({
      id: "a11y-image-alt-1",
      rule_id: "a11y/image-alt",
      title: "Images must have alternative text",
      url: "https://example.com/about",
    });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const [result] = parseSarif(renderSarifReport(report)).runs[0]?.results ?? [];

    expect(result).toEqual({
      ruleId: "a11y/image-alt",
      ruleIndex: 0,
      level: "note",
      message: { text: "Images must have alternative text" },
      locations: [{ physicalLocation: { artifactLocation: { uri: "https://example.com/about" } } }],
      partialFingerprints: { "foxholeFindingId/v1": "a11y-image-alt-1" },
      properties: { category: "a11y", severity: "minor", effort: "low" },
    });
  });

  it("maps critical to error, major to warning and minor to note", () => {
    const findings = (["critical", "major", "minor"] as const).map((severity) =>
      makeFinding({ id: severity, severity, rule_id: `a11y/${severity}` }),
    );
    const report = makeReport([makePage([okCategory()], findings)]);

    const results = parseSarif(renderSarifReport(report)).runs[0]?.results ?? [];

    expect(results.map((result) => result.level)).toEqual(["error", "warning", "note"]);
  });

  it("lists each rule once, with the fix text when the report has a fix for it", () => {
    const findings = [
      makeFinding({ id: "one", rule_id: "a11y/image-alt" }),
      makeFinding({ id: "two", rule_id: "a11y/image-alt", url: "https://example.com/b" }),
      makeFinding({
        id: "three",
        rule_id: "semantic/missing-h1",
        title: "No h1",
        recommendation: "Add one.",
      }),
    ];
    const report = {
      ...makeReport([makePage([okCategory()], findings)]),
      prioritized_fixes: [
        makeFix({ title: "Catalog title", recommendation: "Catalog recommendation." }),
      ],
    };

    const run = parseSarif(renderSarifReport(report)).runs[0];

    expect(run?.tool.driver.rules).toEqual([
      {
        id: "a11y/image-alt",
        shortDescription: { text: "Catalog title" },
        help: { text: "Catalog recommendation." },
      },
      {
        id: "semantic/missing-h1",
        shortDescription: { text: "No h1" },
        help: { text: "Add one." },
      },
    ]);
    expect(run?.results.map((result) => result.ruleIndex)).toEqual([0, 0, 1]);
  });

  it("marks the invocation unsuccessful and names each errored check", () => {
    const report = makeReport([makePage([erroredCategory("Lighthouse timed out")])]);

    const [invocation] = parseSarif(renderSarifReport(report)).runs[0]?.invocations ?? [];

    expect(invocation?.executionSuccessful).toBe(false);
    expect(invocation?.toolExecutionNotifications).toEqual([
      {
        level: "error",
        message: { text: "Performance check errored: Lighthouse timed out" },
        locations: [{ physicalLocation: { artifactLocation: { uri: "https://example.com" } } }],
      },
    ]);
  });

  it("marks a run with no errored checks successful", () => {
    const report = makeReport([makePage([okCategory()])]);

    const [invocation] = parseSarif(renderSarifReport(report)).runs[0]?.invocations ?? [];

    expect(invocation).toEqual({ executionSuccessful: true, toolExecutionNotifications: [] });
  });
});
