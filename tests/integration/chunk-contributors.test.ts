import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Finding } from "../../src/types/index.js";
import { auditReportSchema } from "../../src/types/schema.js";

const execFileAsync = promisify(execFile);
const binary = path.resolve(import.meta.dirname, "..", "..", "bin", "foxhole.js");
const KB = 1024;

// A generated line of exactly `bytes` bytes: a comment, so the chunk still runs.
function commentLine(bytes: number): string {
  return `/*${"a".repeat(bytes - 4)}*/`;
}

let buildDir: string;

// A Vite-style vendor chunk, which foxhole sizes from its Content-Length without reading it, whose
// first line comes from src/one.ts and second from src/two.ts.
beforeAll(async () => {
  buildDir = await fs.mkdtemp(path.join(os.tmpdir(), "foxhole-chunk-"));
  const assets = path.join(buildDir, "assets");
  await fs.mkdir(assets);
  const chunk = [
    commentLine(150 * KB),
    commentLine(60 * KB),
    "//# sourceMappingURL=vendor-big.js.map",
  ].join("\n");
  const map = {
    version: 3,
    names: [],
    sources: ["../src/one.ts", "../src/two.ts"],
    mappings: "AAAA;ACAA",
  };
  await Promise.all([
    fs.writeFile(
      path.join(buildDir, "index.html"),
      '<!doctype html><html lang="en"><title>Chunk</title><script src="/assets/vendor-big.js"></script></html>',
    ),
    fs.writeFile(path.join(assets, "vendor-big.js"), chunk),
    fs.writeFile(path.join(assets, "vendor-big.js.map"), JSON.stringify(map)),
  ]);
});

afterAll(async () => {
  await fs.rm(buildDir, { recursive: true, force: true });
});

async function largeChunkFinding(extraArgs: string[]): Promise<Finding | undefined> {
  const { stdout } = await execFileAsync(process.execPath, [
    binary,
    "run",
    "--build",
    buildDir,
    "--urls",
    "/index.html",
    "--checks",
    "bundle",
    "--output",
    "json",
    "--threshold",
    "0",
    "--quiet",
    ...extraArgs,
  ]);
  const report = auditReportSchema.parse(JSON.parse(stdout));
  return report.pages[0]?.findings.find((f) => f.rule_id === "bundle/large-javascript-chunk");
}

describe("large chunk contributors from a --build source map", () => {
  it("lists the chunk's original modules by the bytes each produced", async () => {
    const finding = await largeChunkFinding([]);

    expect(finding?.kind).toBe("framework");
    expect(finding?.detail).toBe(
      "Largest original modules: src/one.ts (150.0 KB), src/two.ts (60.0 KB).",
    );
  });

  it("lists none with --source-maps off", async () => {
    const finding = await largeChunkFinding(["--source-maps", "off"]);

    expect(finding).toBeDefined();
    expect(finding?.detail).toBeNull();
  });
});
