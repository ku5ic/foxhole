import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";

import { readPackageJsonVersion } from "../src/version.js";

const TMP = path.join(tmpdir(), "foxhole-version-test");

beforeAll(() => {
  mkdirSync(TMP, { recursive: true });
});

afterAll(() => {
  rmSync(TMP, { recursive: true, force: true });
});

describe("readPackageJsonVersion", () => {
  it("returns the version string from a valid package.json", () => {
    const p = path.join(TMP, "valid.json");
    writeFileSync(p, JSON.stringify({ version: "1.2.3" }));
    expect(readPackageJsonVersion(p)).toBe("1.2.3");
  });

  it("returns 'unknown' when the file does not exist", () => {
    expect(readPackageJsonVersion(path.join(TMP, "nonexistent.json"))).toBe("unknown");
  });

  it("returns 'unknown' when the JSON is malformed", () => {
    const p = path.join(TMP, "bad.json");
    writeFileSync(p, "{ not valid json }");
    expect(readPackageJsonVersion(p)).toBe("unknown");
  });

  it("returns 'unknown' when the version field is absent", () => {
    const p = path.join(TMP, "no-version.json");
    writeFileSync(p, JSON.stringify({ name: "test" }));
    expect(readPackageJsonVersion(p)).toBe("unknown");
  });

  it("returns 'unknown' when version is a number, not a string", () => {
    const p = path.join(TMP, "number-version.json");
    writeFileSync(p, JSON.stringify({ version: 1 }));
    expect(readPackageJsonVersion(p)).toBe("unknown");
  });

  it("returns 'unknown' when version is null", () => {
    const p = path.join(TMP, "null-version.json");
    writeFileSync(p, JSON.stringify({ version: null }));
    expect(readPackageJsonVersion(p)).toBe("unknown");
  });
});
