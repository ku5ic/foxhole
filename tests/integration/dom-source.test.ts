import type { Browser, BrowserServer, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runAxe } from "../../src/runner/axe.js";
import { createBrowser, createPage } from "../../src/runner/browser.js";
import { runSemanticChecks } from "../../src/runner/semantic.js";
import type { RunnerFinding } from "../../src/types/index.js";

const PAGE_URL = "http://127.0.0.1/index.html";

// Each img and li gets the metadata a Svelte dev build sets, line 1, 2, ... in page order. No
// attribute tells them apart, so axe's targets for them need a > combinator.
const TAG_ELEMENTS = `
  document.querySelectorAll("img, li").forEach((element, index) => {
    element.__svelte_meta = { loc: { file: "src/App.svelte", line: index + 1, column: 2 } };
  });
`;

let browser: Browser;
let server: BrowserServer;

beforeAll(async () => {
  ({ browser, server } = await createBrowser({ sandbox: true }));
});

afterAll(async () => {
  await browser.close();
  await server.close();
});

async function pageWith(body: string): Promise<Page> {
  const page = await createPage(browser, {
    origin: "http://127.0.0.1",
    headers: {},
    storageState: undefined,
    timeoutMs: 10_000,
  });
  await page.setContent(
    `<!doctype html><html lang="en"><title>t</title><body><h1>t</h1>${body}<script>${TAG_ELEMENTS}</script></body></html>`,
  );
  return page;
}

function imageCandidateLines(findings: RunnerFinding[]): (number | null)[] {
  return findings
    .filter((finding) => finding.rule_id === "semantic/img-no-alt")
    .map((finding) => finding.source_candidate?.line ?? null);
}

describe("source candidates read in a real browser", () => {
  it("gives each of two img elements its own location", async () => {
    const page = await pageWith('<img src="a.png"><img src="b.png">');
    try {
      const { findings } = await runSemanticChecks(page, PAGE_URL, "auto");

      expect(imageCandidateLines(findings)).toEqual([1, 2]);
    } finally {
      await page.close();
    }
  });

  it("finds an axe node by its raw target, whose > sanitizing strips", async () => {
    const page = await pageWith("<div><li>a</li></div><div><li>b</li></div>");
    try {
      const { findings } = await runAxe(page, PAGE_URL, "auto");
      const listItems = findings.filter((finding) => finding.rule_id === "a11y/listitem");

      expect(listItems.map((finding) => finding.source_candidate?.line)).toEqual([1, 2]);
      expect(listItems.every((finding) => finding.selector?.includes(">") === false)).toBe(true);
    } finally {
      await page.close();
    }
  });

  it("reports a shadow DOM node by its path, with no other element's location", async () => {
    const page = await pageWith(
      `<img alt="light" src="a.png"><div id="host"></div><script>
        document.getElementById("host").attachShadow({ mode: "open" }).innerHTML = '<img src="a.png">';
      </script>`,
    );
    try {
      const { findings } = await runAxe(page, PAGE_URL, "auto");
      const imageAlts = findings.filter((finding) => finding.rule_id === "a11y/image-alt");

      expect(imageAlts.map((finding) => finding.selector)).toEqual(["#host img"]);
      expect(imageAlts[0]?.source_candidate).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it("reads no location with source maps off", async () => {
    const page = await pageWith('<img src="a.png">');
    try {
      const { findings } = await runSemanticChecks(page, PAGE_URL, "off");

      expect(imageCandidateLines(findings)).toEqual([null]);
    } finally {
      await page.close();
    }
  });
});
