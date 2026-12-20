import http from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAuditReport } from "../../src/audit/index.js";
import type { CheckCategory } from "../../src/types/index.js";
import { AUDIT_DEFAULTS } from "../helpers/reports.js";

let server: http.Server;
let origin: string;
// A second local service the audited page tries to reach; it records every request it gets.
let localService: http.Server;
let localServiceUrl: string;
const localServiceRequests: string[] = [];

async function listenOnLoopback(target: http.Server): Promise<string> {
  await new Promise<void>((resolve) => {
    target.listen(0, "127.0.0.1", resolve);
  });
  const address = target.address();
  if (address === null || typeof address === "string") throw new Error("server has no port");
  return `http://127.0.0.1:${String(address.port)}`;
}

beforeAll(async () => {
  localService = http.createServer((request, response) => {
    localServiceRequests.push(request.url ?? "");
    response.end("secret");
  });
  localServiceUrl = await listenOnLoopback(localService);
  server = http.createServer((request, response) => {
    if (request.url === "/redirect") {
      response.writeHead(302, { location: "http://10.0.0.1/" }).end();
      return;
    }
    if (request.url === "/robots.txt") {
      response.end(`Agentmap: ${localServiceUrl}/ard.json`);
      return;
    }
    if (request.url === "/calls-local-service") {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(
          `<!doctype html><html lang="en"><title>ok</title><h1>ok</h1><img alt="" src="${localServiceUrl}/img"><script>fetch("${localServiceUrl}/fetch").catch(() => {});</script></html>`,
        );
      return;
    }
    response
      .writeHead(200, { "content-type": "text/html" })
      .end('<!doctype html><html lang="en"><title>ok</title><h1>ok</h1></html>');
  });
  origin = await listenOnLoopback(server);
});

afterAll(async () => {
  for (const target of [server, localService]) {
    await new Promise<void>((resolve) => {
      target.close(() => {
        resolve();
      });
    });
  }
});

function auditWithGuard(
  url: string,
  checks: CheckCategory[] = ["perf", "a11y"],
): ReturnType<typeof buildAuditReport> {
  return buildAuditReport({
    urls: [url],
    ...AUDIT_DEFAULTS,
    checks,
    inputMode: "url",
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

  it("keeps the audited page from reaching another local port", async () => {
    const report = await auditWithGuard(`${origin}/calls-local-service`);

    expect(report.pages[0]?.status).toBe("ok");
    expect(localServiceRequests).toEqual([]);
  });

  it("keeps the agent manifest robots.txt names from reaching another local port", async () => {
    const report = await auditWithGuard(`${origin}/`, ["agentic"]);

    // The finding shows Lighthouse tried the manifest, so the empty list is the guard's doing.
    const manifest = report.pages[0]?.findings.find(
      (finding) => finding.rule_id === "agentic/ard-schema",
    );
    expect(manifest?.detail).toContain("HTTP status 403");
    expect(localServiceRequests).toEqual([]);
  });
});
