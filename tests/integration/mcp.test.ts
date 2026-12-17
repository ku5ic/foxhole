import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");

// The page fields the build-audit test reads.
const agentFindingSchema = z.object({ rule_id: z.string() });
const agentPageSchema = z.object({ status: z.string(), findings: z.array(agentFindingSchema) });

let client: Client;

async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return CallToolResultSchema.parse(
    await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 }),
  );
}

beforeAll(async () => {
  client = new Client({ name: "integration", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.join(repoRoot, "bin", "foxhole.js"), "mcp"],
      cwd: repoRoot,
    }),
  );
});

afterAll(async () => {
  await client.close();
});

describe("foxhole mcp", () => {
  it("audits a build inside its working directory and ranks the fixes by report_id", async () => {
    const audit = await call("run_accessibility_audit", {
      build: "tests/fixtures/static",
      urls: ["/strict-csp.html"],
    });
    const pages = z.array(agentPageSchema).parse(audit.structuredContent?.["pages"]);

    expect(audit.isError).toBeFalsy();
    expect(pages[0]?.status).toBe("ok");
    expect(pages[0]?.findings.map((finding) => finding.rule_id)).toContain("a11y/image-alt");

    const fixes = await call("get_prioritized_fixes", {
      report_id: audit.structuredContent?.["report_id"],
      category: ["a11y"],
    });

    expect(fixes.structuredContent?.["fixes"]).toEqual(
      expect.arrayContaining([expect.objectContaining({ rule_id: "a11y/image-alt" })]),
    );
  });
});
