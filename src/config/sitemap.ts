import zlib from "node:zlib";

import { ConfigError } from "../errors.js";
import { DEFAULT_MAX_URLS } from "./defaults.js";
import { validatePositiveInteger, validateUrl } from "./validate.js";

// The sitemaps protocol caps a sitemap at 50 MB uncompressed.
const MAX_SITEMAP_BYTES = 50 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 30_000;

// The protocol requires <loc> text to be entity-escaped, so a scan for <loc>, CDATA and the
// five XML entities reads it without an XML parser. Both patterns are linear: no nested
// quantifiers.
const LOC = /<loc>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))<\/loc>/g;
const SITEMAP_INDEX = /<sitemapindex[\s>]/;
const ENTITY = /&(amp|lt|gt|quot|apos);/g;
const ENTITY_TEXT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

interface ScannedSitemap {
  isIndex: boolean;
  locs: string[];
}

interface SitemapUrls {
  urls: string[];
  // What was dropped or cut, for the caller to report.
  notes: string[];
}

function scanSitemap(xml: string): ScannedSitemap {
  const locs = Array.from(xml.matchAll(LOC), (match) =>
    (
      match[1] ?? (match[2] ?? "").replaceAll(ENTITY, (_, name: string) => ENTITY_TEXT[name] ?? "")
    ).trim(),
  );
  return { isIndex: SITEMAP_INDEX.test(xml), locs };
}

async function readCappedBytes(body: ReadableStream<Uint8Array>, url: string): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_SITEMAP_BYTES) throw new ConfigError(`Sitemap ${url} is larger than 50 MB`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const GZIP_MAGIC = Buffer.from("1f8b", "hex");

// A .xml.gz sitemap usually comes with no Content-Encoding, so fetch hands over the gzip bytes.
function decodeSitemap(bytes: Buffer): string {
  const gzipped = bytes.subarray(0, GZIP_MAGIC.length).equals(GZIP_MAGIC);
  const xml = gzipped ? zlib.gunzipSync(bytes, { maxOutputLength: MAX_SITEMAP_BYTES }) : bytes;
  return xml.toString("utf8");
}

// fetch refuses a URL with credentials, so a sitemap URL's credentials go as basic auth.
function basicAuthHeaders(sitemapUrl: string): Record<string, string> {
  const { username, password } = new URL(sitemapUrl);
  if (username === "" && password === "") return {};
  const credentials = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`;
  return { authorization: `Basic ${Buffer.from(credentials).toString("base64")}` };
}

// url carries no credentials, so errors can quote it.
async function fetchSitemap(url: string, headers: Record<string, string>): Promise<ScannedSitemap> {
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (cause) {
    throw new ConfigError(`Could not fetch sitemap ${url}`, cause);
  }
  if (!response.ok || response.body === null) {
    throw new ConfigError(`Sitemap ${url} answered HTTP ${String(response.status)}`);
  }
  try {
    return scanSitemap(decodeSitemap(await readCappedBytes(response.body, url)));
  } catch (cause) {
    if (cause instanceof ConfigError) throw cause;
    throw new ConfigError(`Could not read sitemap ${url}`, cause);
  }
}

// Same-origin page URLs gathered so far, normalized and each once, in sitemap order, with a
// count of the entries dropped for another origin or an unparseable URL.
class PageUrls {
  private readonly origin: string;
  readonly urls = new Set<string>();
  dropped = 0;

  constructor(origin: string) {
    this.origin = origin;
  }

  add(locs: string[]): void {
    for (const loc of locs) {
      const parsed = URL.canParse(loc) ? new URL(loc) : undefined;
      if (parsed?.origin === this.origin) this.urls.add(parsed.href);
      else this.dropped++;
    }
  }
}

// Page URLs from a sitemap, or from the same-origin sitemaps a sitemap index lists, one level
// deep. Children are fetched in order until more than maxUrls pages are known, with the root's
// headers, since they share its origin.
async function gatherPageUrls(
  root: ScannedSitemap,
  origin: string,
  headers: Record<string, string>,
  maxUrls: number,
): Promise<PageUrls> {
  const pages = new PageUrls(origin);
  if (!root.isIndex) {
    pages.add(root.locs);
    return pages;
  }
  const children = new PageUrls(origin);
  children.add(root.locs);
  pages.dropped = children.dropped;
  for (const child of children.urls) {
    if (pages.urls.size > maxUrls) break;
    const sitemap = await fetchSitemap(child, headers);
    if (!sitemap.isIndex) pages.add(sitemap.locs);
  }
  return pages;
}

// An explicit list of pages from a sitemap, never a crawl: same origin only, deduped, capped.
async function readSitemapUrls(sitemapUrl: string, maxUrls: number): Promise<SitemapUrls> {
  const url = validateUrl(sitemapUrl);
  const origin = new URL(url).origin;
  const headers = basicAuthHeaders(sitemapUrl);
  const pages = await gatherPageUrls(await fetchSitemap(url, headers), origin, headers, maxUrls);
  if (pages.urls.size === 0) {
    throw new ConfigError(`Sitemap ${url} lists no page on ${origin}`);
  }

  const notes: string[] = [];
  if (pages.dropped > 0) {
    const noun = pages.dropped === 1 ? "URL" : "URLs";
    notes.push(`Dropped ${String(pages.dropped)} sitemap ${noun} on another origin.`);
  }
  if (pages.urls.size > maxUrls) {
    notes.push(
      `Audited the first ${String(maxUrls)} sitemap URLs (--max-urls); the sitemap lists more.`,
    );
  }
  return { urls: [...pages.urls].slice(0, maxUrls), notes };
}

// --sitemap names the targets on its own, so it takes no other target flag.
async function resolveSitemapTargets(flags: {
  sitemap: string;
  maxUrls?: number | undefined;
  url?: string | undefined;
  urls?: string | undefined;
  build?: string | undefined;
}): Promise<SitemapUrls & { inputMode: "sitemap" }> {
  const conflict = (["url", "urls", "build"] as const).find((name) => flags[name] !== undefined);
  if (conflict !== undefined) {
    throw new ConfigError(`--sitemap and --${conflict} are mutually exclusive`);
  }
  const maxUrls = validatePositiveInteger("--max-urls", flags.maxUrls ?? DEFAULT_MAX_URLS);
  return { ...(await readSitemapUrls(flags.sitemap, maxUrls)), inputMode: "sitemap" };
}

export { resolveSitemapTargets };
/**
@internal
*/
export { readSitemapUrls };
