import http from "node:http";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { buildAuditReport } from "../../src/audit/index.js";
import type { AuditReport, CheckCategory, StorageState } from "../../src/types/index.js";

const AUTH_HEADER = "x-auth";
const AUTH_TOKEN = "let-me-in";
const SESSION_COOKIE = "session=abc";

let site: http.Server;
let thirdParty: http.Server;
let siteOrigin: string;
let thirdPartyHeaders: string[] = [];

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("server has no port");
  return `http://127.0.0.1:${String(address.port)}`;
}

async function close(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

beforeAll(async () => {
  // Another port is another origin, so this stands in for a third-party script host.
  thirdParty = http.createServer((request, response) => {
    const header = request.headers[AUTH_HEADER];
    if (typeof header === "string") thirdPartyHeaders.push(header);
    response.writeHead(200, { "content-type": "text/javascript" }).end("");
  });
  const thirdPartyOrigin = await listen(thirdParty);

  site = http.createServer((request, response) => {
    const authorized =
      request.headers[AUTH_HEADER] === AUTH_TOKEN ||
      (request.headers.cookie ?? "").includes(SESSION_COOKIE);
    if (!authorized) {
      response.writeHead(401).end();
      return;
    }
    response
      .writeHead(200, { "content-type": "text/html" })
      .end(
        `<!doctype html><html lang="en"><title>Dashboard</title><main><h1>Dashboard</h1></main><script src="${thirdPartyOrigin}/widget.js"></script></html>`,
      );
  });
  siteOrigin = await listen(site);
});

afterAll(async () => {
  await Promise.all([close(site), close(thirdParty)]);
});

beforeEach(() => {
  thirdPartyHeaders = [];
});

function audit(
  checks: CheckCategory[],
  auth: { headers?: Record<string, string>; storageState?: StorageState },
): Promise<AuditReport> {
  return buildAuditReport({
    urls: [`${siteOrigin}/dashboard`],
    checks,
    quiet: true,
    throttling: "none",
    inputMode: "url",
    concurrency: 1,
    perfRuns: 1,
    sourceMaps: "auto",
    sandbox: true,
    headers: auth.headers ?? {},
    storageState: auth.storageState,
  });
}

function categoryStatuses(report: AuditReport): Record<string, string> {
  return Object.fromEntries(
    (report.pages[0]?.categories ?? []).map((category) => [category.category, category.status]),
  );
}

describe("authenticated pages in a real browser", () => {
  it("errors a page that answers 401 when no credentials are given", async () => {
    const report = await audit(["a11y"], {});

    expect(report.pages[0]?.status).toBe("errored");
    expect(report.pages[0]?.error?.message).toContain("HTTP 401");
  });

  it("sends --header to the page and to Lighthouse", async () => {
    const report = await audit(["a11y", "perf"], { headers: { [AUTH_HEADER]: AUTH_TOKEN } });

    expect(report.pages[0]?.status).toBe("ok");
    expect(categoryStatuses(report)).toMatchObject({ a11y: "ok", perf: "ok" });
  });

  it("keeps the header off requests to other origins outside Lighthouse", async () => {
    await audit(["a11y", "semantic", "bundle"], { headers: { [AUTH_HEADER]: AUTH_TOKEN } });

    expect(thirdPartyHeaders).toEqual([]);
  });

  it("sends storage state cookies to the page and to Lighthouse", async () => {
    const storageState: StorageState = {
      cookies: [
        {
          name: "session",
          value: "abc",
          domain: "127.0.0.1",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    };

    const report = await audit(["a11y", "perf"], { storageState });

    expect(report.pages[0]?.status).toBe("ok");
    expect(categoryStatuses(report)).toMatchObject({ a11y: "ok", perf: "ok" });
  });
});
