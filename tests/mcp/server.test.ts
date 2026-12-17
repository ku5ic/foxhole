import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { buildAuditReport } from "../../src/audit/index.js";
import { RunnerError } from "../../src/errors.js";
import { createMcpServer } from "../../src/mcp/index.js";
import { emptyReport } from "../helpers/reports.js";
import { readAuditReport } from "../../src/audit/read-report.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const sampleReport = await readAuditReport(
  fileURLToPath(new URL("../fixtures/sample-report.json", import.meta.url)),
);

// The JSON Schema fields the input-schema test reads.
const itemsSchema = z.object({ enum: z.array(z.string()).optional() });
const propertySchema = z.object({ type: z.string().optional(), items: itemsSchema.optional() });
const inputPropertiesSchema = z.record(z.string(), propertySchema);
const textContentSchema = z.array(z.object({ text: z.string() }));

async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return CallToolResultSchema.parse(await client.callTool({ name, arguments: args }));
}

vi.mock("../../src/audit/index.js", () => ({ buildAuditReport: vi.fn() }));
vi.mock("../../src/config/discover.js", () => ({
  discoverConfig: vi.fn(() => Promise.resolve(undefined)),
}));

const AUDIT_TOOLS = new Set(["run_full_audit", "run_accessibility_audit", "run_performance_audit"]);

let client: Client;

beforeEach(async () => {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createMcpServer().connect(serverTransport);
  client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());
});

afterEach(async () => {
  await client.close();
});

describe("tool listing", () => {
  it("describes every input, declares an output schema and marks every tool read-only", async () => {
    const { tools } = await client.listTools();

    expect(tools).toHaveLength(6);
    for (const tool of tools) {
      const properties = Object.entries(tool.inputSchema.properties ?? {});
      for (const [name, property] of properties) {
        expect(
          (property as { description?: string }).description,
          `${tool.name}.${name}`,
        ).toBeTruthy();
      }
      expect(tool.outputSchema, tool.name).toBeDefined();
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.annotations?.openWorldHint, tool.name).toBe(AUDIT_TOOLS.has(tool.name));
    }
  });

  it("takes checks and urls as lists, checks limited to the known categories", async () => {
    const { tools } = await client.listTools();
    const fullAudit = tools.find((tool) => tool.name === "run_full_audit");
    const properties = inputPropertiesSchema.parse(fullAudit?.inputSchema.properties);

    expect(properties["urls"]?.type).toBe("array");
    expect(properties["checks"]?.items?.enum).toEqual(["perf", "a11y", "semantic", "bundle"]);
  });
});

describe("tool calls", () => {
  it("returns the report as structured content as well as text", async () => {
    const result = await call("run_full_audit", { url: "https://example.com" });

    expect(result.isError).toBeFalsy();
    const [content] = textContentSchema.parse(result.content);
    expect(result.structuredContent).toEqual(JSON.parse(content?.text ?? ""));
  });

  it("marks a failed audit with isError", async () => {
    vi.mocked(buildAuditReport).mockRejectedValue(new RunnerError("browser failed"));

    const result = await client.callTool({
      name: "run_full_audit",
      arguments: { url: "https://example.com" },
    });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("browser failed");
  });

  it("refuses a check outside the known categories", async () => {
    const result = await client.callTool({
      name: "run_full_audit",
      arguments: { url: "https://example.com", checks: ["notacheck"] },
    });

    expect(result.isError).toBe(true);
    expect(buildAuditReport).not.toHaveBeenCalled();
  });

  it("sends a progress notification per audited page", async () => {
    vi.mocked(buildAuditReport).mockImplementation((options) => {
      options.onPageAudited?.(1, 2, "https://example.com/a");
      options.onPageAudited?.(2, 2, "https://example.com/b");
      return Promise.resolve(emptyReport());
    });
    const progress: number[] = [];

    await client.callTool(
      {
        name: "run_full_audit",
        arguments: { urls: ["https://example.com/a", "https://example.com/b"] },
      },
      undefined,
      {
        onprogress: (update): void => {
          progress.push(update.progress);
        },
      },
    );

    expect(progress).toEqual([1, 2]);
  });
});

describe("follow-up tools by report_id", () => {
  it("ranks and filters the fixes of an audit the server just ran", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(sampleReport);
    const audit = await call("run_full_audit", { url: "https://example.com" });
    const reportId = audit.structuredContent?.["report_id"];

    const fixes = await call("get_prioritized_fixes", {
      report_id: reportId,
      severity: ["critical"],
    });

    expect(typeof reportId).toBe("string");
    expect(fixes.structuredContent?.["fixes"]).toEqual([
      expect.objectContaining({ rank: 1, severity: "critical" }),
    ]);
  });

  it("compares two audits by their report ids", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(sampleReport);
    const before = await call("run_accessibility_audit", { url: "https://example.com" });
    const after = await call("run_performance_audit", { url: "https://example.com" });

    const diff = await call("compare_runs", {
      before_report_id: before.structuredContent?.["report_id"],
      after_report_id: after.structuredContent?.["report_id"],
    });

    expect(diff.isError).toBeFalsy();
    expect(diff.structuredContent?.["unchanged"]).toHaveLength(2);
  });
});

describe("build input", () => {
  it("serves a build inside the working directory and audits its paths", async () => {
    await call("run_accessibility_audit", {
      build: "tests/fixtures/static",
      urls: ["/index.html"],
    });

    const [options] = vi.mocked(buildAuditReport).mock.calls[0] ?? [];
    expect(options?.build).toBe(path.resolve("tests/fixtures/static"));
    expect(options?.urls).toEqual(["/index.html"]);
    expect(options?.inputMode).toBe("build");
  });

  it("refuses a build outside the working directory", async () => {
    const result = await call("run_accessibility_audit", { build: "..", urls: ["/index.html"] });

    expect(result.isError).toBe(true);
    expect(buildAuditReport).not.toHaveBeenCalled();
  });
});
