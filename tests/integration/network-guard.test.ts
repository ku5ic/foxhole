import http from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAuditReport } from "../../src/audit/index.js";

let server: http.Server;
let origin: string;

beforeAll(async () => {
  server = http.createServer((request, response) => {
    if (request.url === "/redirect") {
      response.writeHead(302, { location: "http://10.0.0.1/" }).end();
      return;
    }
    response
      .writeHead(200, { "content-type": "text/html" })
      .end('<!doctype html><html lang="en"><title>ok</title><h1>ok</h1></html>');
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("server has no port");
  origin = `http://127.0.0.1:${String(address.port)}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
});

function auditWithGuard(url: string): ReturnType<typeof buildAuditReport> {
  return buildAuditReport({
    urls: [url],
    checks: ["perf", "a11y"],
    quiet: true,
    throttling: "none",
    inputMode: "url",
    concurrency: 1,
    perfRuns: 1,
    sourceMaps: "auto",
    sandbox: true,
    blockPrivateNetwork: true,
  });
}

describe("network guard in a real browser", () => {
  it("errors a page that redirects into a private range", async () => {
    const report = await auditWithGuard(`${origin}/redirect`);

    expect(report.pages[0]?.status).toBe("errored");
    expect(report.pages[0]?.error?.message).toContain("private network");
  });

  it("audits a plain loopback page", async () => {
    const report = await auditWithGuard(`${origin}/`);

    expect(report.pages[0]?.status).toBe("ok");
  });
});
