import { describe, it, expect } from "vitest";

import {
  validateUrl,
  validateChecks,
  validateThreshold,
  validatePositiveInteger,
  parseNumberFlag,
} from "../../src/config/validate.js";
import { ConfigError } from "../../src/errors.js";

describe("validateUrl", () => {
  it("accepts an http URL and returns the normalized form", () => {
    expect(validateUrl("http://example.com")).toBe("http://example.com/");
  });

  it("accepts an https URL with a path and preserves it", () => {
    expect(validateUrl("https://example.com/path?q=1")).toBe("https://example.com/path?q=1");
  });

  it("returns the normalized string for a URL that is already canonical", () => {
    const url = "https://staging.example.com/app";
    expect(validateUrl(url)).toBe("https://staging.example.com/app");
  });

  it("strips embedded credentials from the returned URL", () => {
    const result = validateUrl("http://user:pass@example.com/");
    expect(result).not.toContain("user:pass@");
    expect(result).toContain("example.com");
  });

  it("rejects a file: URL", () => {
    expect(() => validateUrl("file:///etc/passwd")).toThrow(ConfigError);
  });

  it("rejects a javascript: URL", () => {
    expect(() => validateUrl("javascript:alert(1)")).toThrow(ConfigError);
  });

  it("rejects a data: URL", () => {
    expect(() => validateUrl("data:text/html,<h1>hi</h1>")).toThrow(ConfigError);
  });

  it("rejects a non-URL string", () => {
    expect(() => validateUrl("not-a-url")).toThrow(ConfigError);
  });

  it("error message names the rejected protocol", () => {
    expect(() => validateUrl("file:///tmp/x")).toThrow(/file:/);
  });
});

describe("validateChecks", () => {
  it("accepts all valid categories", () => {
    expect(validateChecks(["perf", "a11y", "semantic", "bundle"])).toEqual([
      "perf",
      "a11y",
      "semantic",
      "bundle",
    ]);
  });

  it("accepts a subset of categories", () => {
    expect(validateChecks(["a11y", "perf"])).toEqual(["a11y", "perf"]);
  });

  it("rejects an invalid category", () => {
    expect(() => validateChecks(["a11y", "unknown"])).toThrow(ConfigError);
  });

  it("error message names the bad value", () => {
    expect(() => validateChecks(["bad"])).toThrow(/bad/);
  });
});

describe("validateThreshold", () => {
  it("accepts 0", () => {
    expect(validateThreshold(0)).toBe(0);
  });

  it("accepts 100", () => {
    expect(validateThreshold(100)).toBe(100);
  });

  it("accepts a value in range", () => {
    expect(validateThreshold(80)).toBe(80);
  });

  it("rejects NaN", () => {
    expect(() => validateThreshold(NaN)).toThrow(ConfigError);
  });

  it("rejects a value below 0", () => {
    expect(() => validateThreshold(-1)).toThrow(ConfigError);
  });

  it("rejects a value above 100", () => {
    expect(() => validateThreshold(101)).toThrow(ConfigError);
  });

  it("rejects Infinity", () => {
    expect(() => validateThreshold(Infinity)).toThrow(ConfigError);
  });
});

describe("validatePositiveInteger", () => {
  it("accepts 1", () => {
    expect(validatePositiveInteger("--concurrency", 1)).toBe(1);
  });

  it("accepts a positive integer greater than 1", () => {
    expect(validatePositiveInteger("--concurrency", 4)).toBe(4);
  });

  it("rejects 0", () => {
    expect(() => validatePositiveInteger("--concurrency", 0)).toThrow(ConfigError);
  });

  it("rejects a negative integer", () => {
    expect(() => validatePositiveInteger("--concurrency", -1)).toThrow(ConfigError);
  });

  it("rejects a non-integer", () => {
    expect(() => validatePositiveInteger("--concurrency", 1.5)).toThrow(ConfigError);
  });

  it("error message names the flag and the bad value", () => {
    expect(() => validatePositiveInteger("--concurrency", 0)).toThrow(/--concurrency .*got 0/);
  });
});

describe("parseNumberFlag", () => {
  it.each([
    ["80.5", 80.5],
    ["-5", -5],
    ["0", 0],
    [undefined, undefined],
  ])("reads %j as %j", (raw, expected) => {
    expect(parseNumberFlag("--threshold", raw)).toBe(expected);
  });

  it.each(["5000abc", "", " 5", "0x2", "1e1", "Infinity", "1.", ".5"])(
    "rejects %j and shows the text as typed",
    (raw) => {
      expect(() => parseNumberFlag("--wait-timeout", raw)).toThrow(
        new ConfigError(`--wait-timeout must be a number (got "${raw}")`),
      );
    },
  );
});
