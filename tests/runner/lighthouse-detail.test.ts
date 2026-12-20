import { describe, expect, it } from "vitest";

import { describeAuditDetails } from "../../src/runner/lighthouse-detail.js";

const CURLY_APOSTROPHE = "\u{2019}";

describe("describeAuditDetails", () => {
  it("names each resource by path with what it could save", () => {
    const details = {
      type: "opportunity",
      items: [
        { url: "https://example.com/assets/app.js?v=1", totalBytes: 9000, wastedBytes: 2048 },
        { url: "https://example.com/a.css", totalBytes: 100, wastedMs: 1800.4 },
        { url: "https://example.com/b.css", totalBytes: 100 },
      ],
    };

    expect(describeAuditDetails(details)).toBe(
      "/assets/app.js (2.0 KB could be saved); /a.css (1800 ms could be saved); /b.css",
    );
  });

  it("names an element by selector, with its resource when it has one", () => {
    const details = {
      type: "table",
      items: [
        { node: { type: "node", selector: "main > img" }, url: "https://example.com/hero.jpg" },
        { node: { type: "node", selector: "p.late" }, score: 0.2 },
      ],
    };

    expect(describeAuditDetails(details)).toBe("main  img /hero.jpg; p.late");
  });

  it("lists only the failed checks of a checklist, in plain ASCII, and its element", () => {
    const details = {
      type: "list",
      items: [
        {
          type: "checklist",
          items: {
            priorityHinted: { label: "fetchpriority=high should be applied", value: false },
            eagerlyLoaded: {
              label: `LCP resources shouldn${CURLY_APOSTROPHE}t use loading=lazy`,
              value: false,
            },
            requestDiscoverable: { label: "Request is discoverable", value: true },
          },
        },
        { type: "node", selector: "img.hero" },
      ],
    };

    expect(describeAuditDetails(details)).toBe(
      "fetchpriority=high should be applied; LCP resources shouldn't use loading=lazy; img.hero",
    );
  });

  it.each([
    [
      "llms.txt errors",
      [
        { message: 'File is missing a required H1 header (e.g., "# Title").' },
        { message: "File is suspiciously short." },
      ],
      'File is missing a required H1 header (e.g., "# Title").; File is suspiciously short.',
    ],
    [
      "manifest errors by the part they are in",
      [{ element: "Root", issue: "Missing required 'entries' array.", severity: "Error" }],
      "Root: Missing required 'entries' array.",
    ],
    [
      "a manifest by its URL, without the query or credentials",
      [{ element: "https://user:pw@cdn.example.com/ard.json?token=abc#x", issue: "Not loaded." }],
      "https://cdn.example.com/ard.json: Not loaded.",
    ],
    [
      "WebMCP errors by form",
      [
        {
          element: { type: "node", selector: "main > form" },
          issue: "Form level `tooldescription` attribute is missing.",
        },
      ],
      "main  form: Form level `tooldescription` attribute is missing.",
    ],
    [
      "accessibility rules by element, in plain ASCII",
      [
        {
          description: `Elements shouldn${CURLY_APOSTROPHE}t lack a name`,
          node: { type: "node", selector: "a.icon" },
        },
        { description: "Documents must have a title" },
      ],
      "a.icon: Elements shouldn't lack a name; Documents must have a title",
    ],
  ])("lists %s", (_case, items, expected) => {
    expect(describeAuditDetails({ type: "table", items })).toBe(expected);
  });

  it("cuts a problem the audited site wrote too long", () => {
    const items = [{ element: "Root", issue: "x".repeat(5000) }];
    expect(describeAuditDetails({ type: "table", items })).toHaveLength("Root: ".length + 200);
  });

  it("follows the longest request chain", () => {
    const details = {
      type: "list",
      items: [
        {
          type: "list-section",
          value: {
            type: "network-tree",
            chains: {
              one: {
                url: "https://example.com/",
                isLongest: true,
                children: {
                  short: { url: "https://example.com/short.js", children: {} },
                  long: { url: "https://example.com/long.css", isLongest: true, children: {} },
                },
              },
            },
          },
        },
        { type: "list-section", value: { type: "text", value: "No origins were preconnected" } },
      ],
    };

    expect(describeAuditDetails(details)).toBe("/ then /long.css");
  });

  it("lists the first five and counts the rest", () => {
    const items = ["a", "b", "c", "d", "e", "f", "g"].map((name) => ({
      url: `https://example.com/${name}.js`,
    }));

    expect(describeAuditDetails({ type: "table", items })).toBe(
      "/a.js; /b.js; /c.js; /d.js; /e.js; and 2 more",
    );
  });

  it.each([
    ["no details", undefined],
    ["a shape it does not know", { type: "filmstrip", items: [{ data: "x" }] }],
    ["an empty table", { type: "table", items: [] }],
    ["items that name nothing", { type: "table", items: [{ groupLabel: "Other", duration: 3 }] }],
    ["malformed items", { type: "table", items: "nope" }],
  ])("gives null for %s", (_case, details) => {
    expect(describeAuditDetails(details)).toBeNull();
  });
});
