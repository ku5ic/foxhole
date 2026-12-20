import { FlattenMap } from "@jridgewell/trace-mapping";
import type { TraceMap } from "@jridgewell/trace-mapping";
import type { Page, Response } from "playwright";

import { BLOCKED_HEADER } from "./network-guard.js";
import { withTimeout } from "./timeout.js";

// A map larger than this is skipped. Playwright reads a body whole, so the size is checked from
// Content-Length before the body is read, and a map without one is skipped.
const MAX_SOURCE_MAP_BYTES = 5 * 1024 * 1024;
const SOURCE_MAP_TIMEOUT_MS = 15_000;
const UNCOMPRESSED = new Set(["", "identity"]);

// ECMA-426: the sourcemap header wins over the comment; x-sourcemap is its deprecated spelling.
const MAP_HEADERS = ["sourcemap", "x-sourcemap"] as const;
const MAP_COMMENT_MARKER = "sourceMappingURL=";
const MAP_COMMENT_OPENERS = ["//#", "//@"] as const;

// The URL a closing `//# sourceMappingURL=<url>` comment names, or null. The page controls this
// line and an inline map makes it megabytes long, so it is scanned with lastIndexOf. A regex
// over it backtracks quadratically.
function mapCommentUrl(line: string): string | null {
  const trimmed = line.trimEnd();
  const markerAt = trimmed.lastIndexOf(MAP_COMMENT_MARKER);
  if (markerAt === -1) return null;
  const opener = trimmed.slice(0, markerAt).trimEnd();
  const url = trimmed.slice(markerAt + MAP_COMMENT_MARKER.length);
  const opened = MAP_COMMENT_OPENERS.some((prefix) => opener.endsWith(prefix));
  return opened && url !== "" && !/\s/.test(url) ? url : null;
}

// The map a script names, resolved against the script's URL, or null when it names none.
function findSourceMapUrl(
  resourceUrl: string,
  headers: Record<string, string>,
  codeTail: string | null,
): string | null {
  const fromHeader = MAP_HEADERS.map((name) => headers[name]).find((value) => value !== undefined);
  const lastLine = codeTail?.trimEnd().split("\n").at(-1) ?? "";
  const named = fromHeader ?? mapCommentUrl(lastLine) ?? "";
  return named !== "" && URL.canParse(named, resourceUrl) ? new URL(named, resourceUrl).href : null;
}

interface MapFetchContext {
  // The audited page; only maps on its origin are fetched.
  pageUrl: string;
  // A page with the audited page's headers and storage state, behind the same network guard.
  openPage: () => Promise<Page>;
  // Why a map could not be used, for the caller to log at the level its mode asks for.
  report: (message: string) => void;
  // Shared by every page of the run.
  cache: SourceMapCache;
}

// One entry per map URL for the whole run, so pages sharing a bundle fetch its map once.
type SourceMapCache = Map<string, Promise<TraceMap | null>>;

class SourceMapRefused extends Error {}

function describeMapUrl(mapUrl: string): string {
  return mapUrl.startsWith("data:") ? "inline source map" : new URL(mapUrl).pathname.slice(0, 200);
}

function decodeDataUrl(mapUrl: string): string {
  const comma = mapUrl.indexOf(",");
  const meta = mapUrl.slice(0, comma);
  const payload = mapUrl.slice(comma + 1);
  if (comma === -1 || payload.length > (MAX_SOURCE_MAP_BYTES * 4) / 3) {
    throw new SourceMapRefused("an inline map that is malformed or larger than 5 MB");
  }
  return meta.endsWith(";base64")
    ? Buffer.from(payload, "base64").toString("utf8")
    : decodeURIComponent(payload);
}

// Why a fetched map can't be read, or null when its body is safe to read.
function refusalFor(response: Response, origin: string): string | null {
  const headers = response.headers();
  if (headers[BLOCKED_HEADER] !== undefined) return "refused by the network guard";
  if (new URL(response.url()).origin !== origin) return "redirected to another origin";
  if (!response.ok()) return `HTTP ${String(response.status())}`;
  if (!UNCOMPRESSED.has(headers["content-encoding"] ?? "")) {
    return "compressed, so its size is unknown";
  }
  const length = headers["content-length"] ?? "";
  if (!/^\d+$/.test(length)) return "no Content-Length";
  return Number(length) > MAX_SOURCE_MAP_BYTES ? "larger than 5 MB" : null;
}

// Through the browser, so the network guard and the origin's headers apply as they do for the
// page. Every check runs before the body is read.
async function fetchMapText(mapUrl: string, context: MapFetchContext): Promise<string> {
  const page = await context.openPage();
  try {
    // Chromium asks for gzip by default, and a compressed map's size is unknown until it is read.
    await page.setExtraHTTPHeaders({ "accept-encoding": "identity" });
    const response = await page.goto(mapUrl);
    if (response === null) throw new SourceMapRefused("no response");
    const refusal = refusalFor(response, new URL(context.pageUrl).origin);
    if (refusal !== null) throw new SourceMapRefused(refusal);
    const body = await response.body();
    return body.toString("utf8");
  } finally {
    await page.close();
  }
}

async function readSourceMap(mapUrl: string, context: MapFetchContext): Promise<TraceMap | null> {
  try {
    const text = mapUrl.startsWith("data:")
      ? decodeDataUrl(mapUrl)
      : await withTimeout(fetchMapText(mapUrl, context), SOURCE_MAP_TIMEOUT_MS, "Source map fetch");
    // FlattenMap reads index maps (ECMA-426 sections) too, into one TraceMap. It resolves a
    // section's sources against the base, and a data: URL is no base for a file path.
    return new FlattenMap(text, mapUrl.startsWith("data:") ? null : mapUrl);
  } catch (error) {
    const reason = error instanceof SourceMapRefused ? error.message : String(error);
    context.report(`source map ${describeMapUrl(mapUrl)} not used: ${reason}`);
    return null;
  }
}

// The parsed map, or null when it is on another origin or could not be fetched or parsed.
async function loadSourceMap(mapUrl: string, context: MapFetchContext): Promise<TraceMap | null> {
  if (!mapUrl.startsWith("data:") && new URL(mapUrl).origin !== new URL(context.pageUrl).origin) {
    context.report(`source map ${describeMapUrl(mapUrl)} not used: on another origin`);
    return null;
  }
  let entry = context.cache.get(mapUrl);
  if (entry === undefined) {
    entry = readSourceMap(mapUrl, context);
    context.cache.set(mapUrl, entry);
  }
  return entry;
}

export { findSourceMapUrl, loadSourceMap };
export type { MapFetchContext, SourceMapCache };
