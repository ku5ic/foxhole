import http from "node:http";
import { gzipSync } from "node:zlib";

import type { Browser, BrowserServer } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createBrowser, createPage } from "../../src/runner/browser.js";
import { startNetworkGuard } from "../../src/runner/network-guard.js";
import { loadSourceMap } from "../../src/runner/source-map.js";
import type { MapFetchContext } from "../../src/runner/source-map.js";

type NetworkGuard = Awaited<ReturnType<typeof startNetworkGuard>>;

const MAP_JSON = JSON.stringify({
  version: 3,
  sources: ["src/app.ts"],
  names: [],
  mappings: "AAAA",
});

let site: http.Server;
let siteOrigin: string;
let other: http.Server;
let otherOrigin: string;

async function listenOnLoopback(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("server has no port");
  return `http://127.0.0.1:${String(address.port)}`;
}

function serveMap(response: http.ServerResponse): void {
  response
    .writeHead(200, {
      "content-type": "application/json",
      "content-length": String(Buffer.byteLength(MAP_JSON)),
    })
    .end(MAP_JSON);
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

beforeAll(async () => {
  other = http.createServer((_request, response) => {
    serveMap(response);
  });
  otherOrigin = await listenOnLoopback(other);
  site = http.createServer((request, response) => {
    if (request.url === "/metadata.map") {
      response.writeHead(302, { location: "http://169.254.169.254/latest.map" }).end();
    } else if (request.url === "/moved.map") {
      response.writeHead(302, { location: `${otherOrigin}/real.map` }).end();
    } else if (
      request.url === "/compressed.map" &&
      request.headers["accept-encoding"]?.includes("gzip") === true
    ) {
      response
        .writeHead(200, { "content-type": "application/json", "content-encoding": "gzip" })
        .end(gzipSync(MAP_JSON));
    } else {
      serveMap(response);
    }
  });
  siteOrigin = await listenOnLoopback(site);
});

afterAll(async () => {
  await Promise.all([closeServer(site), closeServer(other)]);
});

// A real Chromium, behind the guard when one is given, with a fetch context for the site.
async function openSession(
  guard: NetworkGuard | undefined,
): Promise<{ context: MapFetchContext; reports: string[]; close: () => Promise<void> }> {
  const { browser, server }: { browser: Browser; server: BrowserServer } = await createBrowser({
    sandbox: true,
    ...(guard !== undefined && { proxyServer: guard.url }),
  });
  const reports: string[] = [];
  return {
    context: {
      pageUrl: `${siteOrigin}/index.html`,
      openPage: () =>
        createPage(browser, {
          origin: siteOrigin,
          headers: {},
          storageState: undefined,
          timeoutMs: 10_000,
        }),
      report: (message): void => {
        reports.push(message);
      },
      cache: new Map(),
    },
    reports,
    close: async (): Promise<void> => {
      await browser.close();
      await server.close();
    },
  };
}

describe("loadSourceMap with a real browser", () => {
  it("loads a same-origin map", async () => {
    const session = await openSession(undefined);
    try {
      const map = await loadSourceMap(`${siteOrigin}/app.js.map`, session.context);
      expect(map?.sources).toEqual(["src/app.ts"]);
    } finally {
      await session.close();
    }
  });

  it("loads a map from a server that compresses unless asked not to", async () => {
    const session = await openSession(undefined);
    try {
      const map = await loadSourceMap(`${siteOrigin}/compressed.map`, session.context);
      expect(session.reports).toEqual([]);
      expect(map?.sources).toEqual(["src/app.ts"]);
    } finally {
      await session.close();
    }
  });

  it("is refused by the network guard when the map redirects to a private address", async () => {
    const guard = await startNetworkGuard([`${siteOrigin}/index.html`]);
    const session = await openSession(guard);
    try {
      const map = await loadSourceMap(`${siteOrigin}/metadata.map`, session.context);
      expect(map).toBeNull();
      expect(session.reports.join("\n")).toContain("refused by the network guard");
    } finally {
      await session.close();
      await guard.close();
    }
  });

  it("refuses a map that redirects to another origin when no guard runs", async () => {
    const session = await openSession(undefined);
    try {
      const map = await loadSourceMap(`${siteOrigin}/moved.map`, session.context);
      expect(map).toBeNull();
      expect(session.reports.join("\n")).toContain("redirected to another origin");
    } finally {
      await session.close();
    }
  });
});
