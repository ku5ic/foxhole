import { describe, expect, it, vi } from "vitest";
import type { Page, Response } from "playwright";

import { findSourceMapUrl, loadSourceMap } from "../../src/runner/source-map.js";
import type { MapFetchContext } from "../../src/runner/source-map.js";
import { fake } from "../helpers/fake.js";

const PAGE_URL = "http://127.0.0.1:4000/index.html";
const MAP_URL = "http://127.0.0.1:4000/assets/app.js.map";
const MAP_JSON = JSON.stringify({
  version: 3,
  sources: ["src/app.ts"],
  names: [],
  mappings: "AAAA",
});

interface FakeResponseInit {
  url?: string;
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}

function fakeResponse(init: FakeResponseInit = {}): Response {
  const body = init.body ?? MAP_JSON;
  const status = init.status ?? 200;
  return fake<Response>({
    url: () => init.url ?? MAP_URL,
    status: () => status,
    ok: () => status >= 200 && status < 300,
    headers: () => init.headers ?? { "content-length": String(Buffer.byteLength(body)) },
    body: () => Promise.resolve(Buffer.from(body)),
  });
}

// A context whose map page answers goto with the given response, counting each page opened.
function contextFor(goto: () => Promise<Response | null>): MapFetchContext & {
  opened: () => number;
  reports: string[];
} {
  let opened = 0;
  const reports: string[] = [];
  return {
    pageUrl: PAGE_URL,
    openPage: (): Promise<Page> => {
      opened += 1;
      return Promise.resolve(
        fake<Page>({
          goto,
          setExtraHTTPHeaders: () => Promise.resolve(),
          close: () => Promise.resolve(),
        }),
      );
    },
    report: (message): void => {
      reports.push(message);
    },
    cache: new Map(),
    opened: (): number => opened,
    reports,
  };
}

describe("findSourceMapUrl", () => {
  const SCRIPT = "http://127.0.0.1:4000/assets/app.js";

  it("prefers the sourcemap header over the comment", () => {
    expect(
      findSourceMapUrl(
        SCRIPT,
        { sourcemap: "from-header.map" },
        "x()\n//# sourceMappingURL=from-comment.map",
      ),
    ).toBe("http://127.0.0.1:4000/assets/from-header.map");
  });

  it("reads the last line's sourceMappingURL comment", () => {
    expect(findSourceMapUrl(SCRIPT, {}, "x()\n//# sourceMappingURL=app.js.map\n")).toBe(MAP_URL);
  });

  it("reads a comment that follows code on the same line", () => {
    expect(findSourceMapUrl(SCRIPT, {}, "run();//# sourceMappingURL=app.js.map")).toBe(MAP_URL);
  });

  it("finds none when the comment's URL is followed by more text", () => {
    expect(findSourceMapUrl(SCRIPT, {}, "//# sourceMappingURL=app.js.map trailing")).toBeNull();
  });

  // A page controls the line, and an inline map can make it megabytes long, so the scan must
  // stay linear. A backtracking regex took over a second on this 78 KB line.
  it("scans a hostile last line in linear time", () => {
    const line = `${"//#sourceMappingURL=".repeat(4000)}\rx`;

    const start = performance.now();
    findSourceMapUrl(SCRIPT, {}, line);

    expect(performance.now() - start).toBeLessThan(100);
  });

  it("finds none when neither names a map", () => {
    expect(findSourceMapUrl(SCRIPT, {}, "x()")).toBeNull();
    expect(findSourceMapUrl(SCRIPT, {}, null)).toBeNull();
  });
});

describe("loadSourceMap", () => {
  it("parses an inline data: map without a fetch", async () => {
    const context = contextFor(() => Promise.resolve(fakeResponse()));
    const dataUrl = `data:application/json;base64,${Buffer.from(MAP_JSON).toString("base64")}`;

    const map = await loadSourceMap(dataUrl, context);

    expect(map?.sources).toEqual(["src/app.ts"]);
    expect(context.opened()).toBe(0);
  });

  it("flattens an index map's sections", async () => {
    const context = contextFor(() => Promise.resolve(fakeResponse()));
    const index = JSON.stringify({
      version: 3,
      sections: [{ offset: { line: 0, column: 0 }, map: JSON.parse(MAP_JSON) as unknown }],
    });

    const map = await loadSourceMap(
      `data:application/json;base64,${Buffer.from(index).toString("base64")}`,
      context,
    );

    expect(map?.sources).toEqual(["src/app.ts"]);
    expect(context.reports).toEqual([]);
  });

  it("fetches and parses a same-origin map once for two lookups", async () => {
    const goto = vi.fn(() => Promise.resolve(fakeResponse()));
    const context = contextFor(goto);

    const first = await loadSourceMap(MAP_URL, context);
    const second = await loadSourceMap(MAP_URL, context);

    expect(first?.sources).toEqual(["src/app.ts"]);
    expect(second).toBe(first);
    expect(goto).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "on another origin",
      "https://cdn.example.com/app.js.map",
      fakeResponse(),
      "on another origin",
    ],
    [
      "redirected off the origin",
      MAP_URL,
      fakeResponse({ url: "http://127.0.0.1:5000/app.js.map" }),
      "redirected to another origin",
    ],
    [
      "refused by the guard",
      MAP_URL,
      fakeResponse({ headers: { "x-foxhole-blocked": "1", "content-length": "10" } }),
      "refused by the network guard",
    ],
    ["missing Content-Length", MAP_URL, fakeResponse({ headers: {} }), "no Content-Length"],
    [
      "compressed",
      MAP_URL,
      fakeResponse({ headers: { "content-encoding": "gzip", "content-length": "10" } }),
      "compressed",
    ],
    [
      "over 5 MB",
      MAP_URL,
      fakeResponse({ headers: { "content-length": String(6 * 1024 * 1024) } }),
      "larger than 5 MB",
    ],
  ])("uses no map %s, and says why", async (_case, mapUrl, response, reason) => {
    const context = contextFor(() => Promise.resolve(response));

    const map = await loadSourceMap(mapUrl, context);

    expect(map).toBeNull();
    expect(context.reports.join("\n")).toContain(reason);
  });

  it("gives up on a map that takes too long", async () => {
    vi.useFakeTimers();
    try {
      const context = contextFor(() => new Promise<Response | null>(() => undefined));

      const pending = loadSourceMap(MAP_URL, context);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(await pending).toBeNull();
      expect(context.reports.join("\n")).toContain("did not finish");
    } finally {
      vi.useRealTimers();
    }
  });
});
