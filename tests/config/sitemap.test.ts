import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readSitemapUrls, resolveSitemapTargets } from "../../src/config/sitemap.js";
import { ConfigError } from "../../src/errors.js";

const fixtures = path.resolve(import.meta.dirname, "..", "fixtures", "sitemap");

let server: http.Server;
let origin: string;
let requests: string[] = [];

// Serves a fixture with ORIGIN replaced by this server's origin, and 404 for anything else.
async function serveFixture(name: string, response: http.ServerResponse): Promise<void> {
  try {
    const xml = await fs.readFile(path.join(fixtures, name), "utf8");
    response
      .writeHead(200, { "content-type": "application/xml" })
      .end(xml.replaceAll("ORIGIN", () => origin));
  } catch {
    response.writeHead(404).end();
  }
}

beforeAll(async () => {
  server = http.createServer((request, response) => {
    requests.push(request.url ?? "");
    const name = path.basename(request.url ?? "");
    void serveFixture(name, response);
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

describe("readSitemapUrls", () => {
  it("reads each page URL once, decoded, and drops other origins", async () => {
    const { urls, notes } = await readSitemapUrls(`${origin}/pages.xml`, 50);

    expect(urls).toEqual([
      `${origin}/`,
      `${origin}/about`,
      `${origin}/search?q=a&page=2`,
      `${origin}/cdata`,
    ]);
    expect(notes).toContain("Dropped 1 sitemap URL on another origin.");
  });

  it("follows a sitemap index one level, same origin only", async () => {
    requests = [];

    const { urls } = await readSitemapUrls(`${origin}/index.xml`, 50);

    expect(urls).toEqual([
      `${origin}/`,
      `${origin}/about`,
      `${origin}/search?q=a&page=2`,
      `${origin}/cdata`,
      `${origin}/more-1`,
    ]);
    expect(requests).toEqual(["/index.xml", "/pages.xml", "/more.xml"]);
  });

  it("stops at --max-urls and says the sitemap lists more", async () => {
    const { urls, notes } = await readSitemapUrls(`${origin}/pages.xml`, 2);

    expect(urls).toEqual([`${origin}/`, `${origin}/about`]);
    expect(notes).toContain(
      "Audited the first 2 sitemap URLs (--max-urls); the sitemap lists more.",
    );
  });

  it("fails with a ConfigError when the sitemap does not answer 200", async () => {
    await expect(readSitemapUrls(`${origin}/missing.xml`, 50)).rejects.toThrow(ConfigError);
  });
});

describe("resolveSitemapTargets", () => {
  it("audits the sitemap's pages in sitemap mode", async () => {
    const targets = await resolveSitemapTargets({ sitemap: `${origin}/more.xml` });

    expect(targets).toMatchObject({
      urls: [`${origin}/more-1`, `${origin}/`],
      inputMode: "sitemap",
    });
  });

  it("refuses --sitemap with --url before fetching anything", async () => {
    requests = [];

    await expect(
      resolveSitemapTargets({ sitemap: `${origin}/pages.xml`, url: origin }),
    ).rejects.toThrow("--sitemap and --url are mutually exclusive");
    expect(requests).toEqual([]);
  });

  it("refuses a --max-urls below 1", async () => {
    await expect(
      resolveSitemapTargets({ sitemap: `${origin}/pages.xml`, maxUrls: 0 }),
    ).rejects.toThrow("--max-urls must be a positive integer (got 0)");
  });
});
