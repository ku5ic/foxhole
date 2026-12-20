import http from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAuditReport } from "../../src/audit/index.js";
import { createBrowser } from "../../src/runner/browser.js";
import { AUDIT_DEFAULTS } from "../helpers/reports.js";
import { closeServer, listenOnLoopback } from "../helpers/server.js";

// A WebMCP tool with no description, which its schema requires.
const PAGE =
  '<!doctype html><html lang="en"><title>Book</title><main><h1>Book</h1><form toolname="book"><label>Name <input name="name"></label><button>Book</button></form></main></html>';

let site: http.Server;
let siteOrigin: string;

beforeAll(async () => {
  site = http.createServer((request, response) => {
    if (request.url === "/") response.writeHead(200, { "content-type": "text/html" }).end(PAGE);
    else response.writeHead(404).end();
  });
  siteOrigin = await listenOnLoopback(site);
});

afterAll(async () => {
  await closeServer(site);
});

async function hasWebMcp(webMcp: boolean): Promise<boolean> {
  const { browser, server } = await createBrowser({ sandbox: true, webMcp });
  try {
    const page = await browser.newPage();
    await page.goto(siteOrigin);
    return await page.evaluate<boolean>(
      '"modelContext" in navigator || "modelContext" in document',
    );
  } finally {
    await browser.close();
    await server.close();
  }
}

describe("the agentic check in a real browser", () => {
  it("finds a WebMCP form tool with an invalid schema", async () => {
    const report = await buildAuditReport({
      urls: [`${siteOrigin}/`],
      ...AUDIT_DEFAULTS,
      checks: ["agentic"],
      inputMode: "url",
    });

    const findings = report.pages[0]?.findings ?? [];
    expect(findings.map((finding) => finding.rule_id)).toEqual(["agentic/webmcp-schema-validity"]);
    expect(findings[0]?.detail).toContain("tooldescription");
  });

  it("turns WebMCP on only when asked, so other checks audit the browser visitors have", async () => {
    expect(await hasWebMcp(true)).toBe(true);
    expect(await hasWebMcp(false)).toBe(false);
  });
});
