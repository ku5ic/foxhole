import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { readSitemapUrls, resolveSitemapTargets } from "../../src/config/sitemap.js";
import { ConfigError } from "../../src/errors.js";

const fixtures = path.resolve(import.meta.dirname, "..", "fixtures", "sitemap");

let server: http.Server;
let origin: string;
let requests: string[] = [];
let authorizations: (string | undefined)[] = [];

// Serves a fixture with ORIGIN replaced by this server's origin, and 404 for anything else. A
// name ending in .gz gets the fixture gzipped with no Content-Encoding, as static hosts send it.
async function serveFixture(name: string, response: http.ServerResponse): Promise<void> {
  const gzipped = name.endsWith(".gz");
  try {
    const raw = await fs.readFile(path.join(fixtures, name.replace(/\.gz$/, "")), "utf8");
    const xml = raw.replaceAll("ORIGIN", () => origin);
    if (gzipped) {
      response.writeHead(200, { "content-type": "application/gzip" }).end(zlib.gzipSync(xml));
    } else {
      response.writeHead(200, { "content-type": "application/xml" }).end(xml);
    }
  } catch {
    response.writeHead(404).end();
  }
}

beforeAll(async () => {
  server = http.createServer((request, response) => {
    requests.push(request.url ?? "");
    authorizations.push(request.headers.authorization);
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

  it("reads gzipped sitemaps an index lists", async () => {
    const { urls } = await readSitemapUrls(`${origin}/gzip-index.xml`, 50);

    expect(urls).toEqual([`${origin}/more-1`, `${origin}/`]);
  });

  it("sends a sitemap URL's credentials as basic auth, to every sitemap it reads", async () => {
    authorizations = [];
    const credentialed = origin.replace("http://", "http://ci:s3cret@");

    const { urls } = await readSitemapUrls(`${credentialed}/index.xml`, 50);

    expect(urls).toContain(`${origin}/more-1`);
    expect(new Set(authorizations)).toEqual(
      new Set([`Basic ${Buffer.from("ci:s3cret").toString("base64")}`]),
    );
  });

  it("keeps a sitemap URL's password out of its errors", async () => {
    const credentialed = origin.replace("http://", "http://ci:s3cret@");

    await expect(readSitemapUrls(`${credentialed}/missing.xml`, 50)).rejects.toThrow(
      `Sitemap ${origin}/missing.xml answered HTTP 404`,
    );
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
