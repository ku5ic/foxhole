import { describe, expect, it } from "vitest";

import { sanitizeResourceUrl } from "../../src/runner/resource-label.js";

describe("sanitizeResourceUrl", () => {
  it("strips query string", () => {
    expect(sanitizeResourceUrl("https://example.com/a.js?v=123")).toBe("/a.js");
  });

  it("strips fragment", () => {
    expect(sanitizeResourceUrl("https://example.com/a.js#section")).toBe("/a.js");
  });

  it("strips origin, keeping only the path", () => {
    expect(sanitizeResourceUrl("https://cdn.example.com/assets/main.js")).toBe("/assets/main.js");
  });

  it("truncates paths over 200 characters", () => {
    const longPath = "/assets/" + "a".repeat(300) + ".js";
    const result = sanitizeResourceUrl(`https://example.com${longPath}`);
    expect(result.length).toBeLessThanOrEqual(200);
  });

  it("handles non-parseable URLs without throwing", () => {
    expect(() => sanitizeResourceUrl("not-a-url")).not.toThrow();
  });
});
