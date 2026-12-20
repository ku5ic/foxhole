import path from "node:path";

import { describe, it, expect } from "vitest";
import { z } from "zod";

import { renderSarifReport } from "../../src/report/sarif.js";
import {
  erroredCategory,
  makeFinding,
  makeFix,
  makePage,
  makeReport,
  okCategory,
} from "../helpers/reports.js";

const textSchema = z.looseObject({ text: z.string() });
const artifactLocationSchema = z.looseObject({ uri: z.string() });
const physicalLocationSchema = z.looseObject({ artifactLocation: artifactLocationSchema });
const locationsSchema = z.array(z.looseObject({ physicalLocation: physicalLocationSchema }));
const ruleSchema = z.looseObject({
  id: z.string(),
  shortDescription: textSchema,
  help: textSchema,
});
const driverSchema = z.looseObject({
  name: z.string(),
  version: z.string(),
  rules: z.array(ruleSchema),
});
const notificationSchema = z.looseObject({
  level: z.string(),
  message: textSchema,
  locations: locationsSchema,
});
const invocationSchema = z.looseObject({
  executionSuccessful: z.boolean(),
  toolExecutionNotifications: z.array(notificationSchema),
});
const resultSchema = z.looseObject({
  ruleId: z.string(),
  ruleIndex: z.number(),
  level: z.string(),
  message: textSchema,
  locations: locationsSchema,
  partialFingerprints: z.record(z.string(), z.string()),
});
const runSchema = z.looseObject({
  tool: z.looseObject({ driver: driverSchema }),
  invocations: z.array(invocationSchema),
  results: z.array(resultSchema),
});

// The SARIF fields the tests read; loose, so exact comparisons still see every key.
const sarifLogSchema = z.looseObject({
  $schema: z.string(),
  version: z.string(),
  runs: z.array(runSchema),
});

function parseSarif(output: string): z.infer<typeof sarifLogSchema> {
  return sarifLogSchema.parse(JSON.parse(output));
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

  it("says which resource a bundle finding means, and keeps the rule's text general", () => {
    const finding = makeFinding({
      category: "bundle",
      rule_id: "bundle/large-javascript-chunk",
      title: "Single JavaScript resource exceeds 200 KB",
      description: "/assets/app.js is 348.5 KB.",
    });
    const report = makeReport([makePage([okCategory({ category: "bundle" })], [finding])]);

    const run = parseSarif(renderSarifReport(report)).runs[0];

    expect(run?.results[0]?.message.text).toBe(
      "Single JavaScript resource exceeds 200 KB: /assets/app.js is 348.5 KB.",
    );
    expect(run?.tool.driver.rules[0]?.shortDescription.text).toBe(
      "Single JavaScript resource exceeds 200 KB",
    );
  });

  it("reports a finding with a source at its file and line, relative to the source root", () => {
    const source = {
      file: path.join(process.cwd(), "src", "my app", "[id].svelte"),
      line: 4,
      column: 3,
      snippet: "x",
    };
    const report = makeReport([makePage([okCategory()], [makeFinding({ source })])]);

    const [result] = parseSarif(renderSarifReport(report)).runs[0]?.results ?? [];

    expect(result?.locations).toEqual([
      {
        physicalLocation: {
          artifactLocation: { uri: "src/my%20app/%5Bid%5D.svelte", uriBaseId: "%SRCROOT%" },
          region: { startLine: 4, startColumn: 3 },
        },
      },
    ]);
  });

  it("reports a source outside the working directory at its page URL", () => {
    const file = path.join(path.parse(process.cwd()).root, "elsewhere", "App.svelte");
    const finding = makeFinding({
      url: "https://example.com/",
      source: { file, line: 1, column: 1, snippet: null },
    });
    const report = makeReport([makePage([okCategory()], [finding])]);

    const [result] = parseSarif(renderSarifReport(report)).runs[0]?.results ?? [];

    expect(result?.locations).toEqual([
      { physicalLocation: { artifactLocation: { uri: "https://example.com/" } } },
    ]);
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

  it("points each rule's helpUri at its docs", () => {
    const docsUrl = "https://dequeuniversity.com/rules/axe/4.14/image-alt";
    const report = {
      ...makeReport([
        makePage(
          [okCategory()],
          [
            makeFinding({ rule_id: "a11y/image-alt", docs_url: docsUrl }),
            makeFinding({ rule_id: "semantic/missing-h1" }),
          ],
        ),
      ]),
      prioritized_fixes: [makeFix({ docs_url: docsUrl })],
    };

    const rules = parseSarif(renderSarifReport(report)).runs[0]?.tool.driver.rules ?? [];

    expect(rules.map((rule) => rule["helpUri"])).toEqual([docsUrl, undefined]);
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
