import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";
import { z } from "zod";

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const binary = path.join(repoRoot, "bin", "foxhole.js");
const packageJsonText = readFileSync(path.join(repoRoot, "package.json"), "utf8");
const packageVersion = z.object({ version: z.string() }).parse(JSON.parse(packageJsonText)).version;

// execFile rejects with the exit code and both streams on the error.
const failedRunSchema = z.object({ code: z.number(), stdout: z.string(), stderr: z.string() });

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runFoxhole(args: string[]): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [binary, ...args]);
    return { code: 0, stdout, stderr };
  } catch (error) {
    return failedRunSchema.parse(error);
  }
}

describe("foxhole binary", () => {
  it("prints help and exits 0", async () => {
    const result = await runFoxhole(["--help"]);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Usage: foxhole");
  });

  it("prints the package version", async () => {
    const result = await runFoxhole(["--version"]);
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe(packageVersion);
  });

  it("exits non-zero on an unknown flag", async () => {
    const result = await runFoxhole(["--no-such-flag"]);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("unknown option");
  });

  it("exits 2 when run has no target", async () => {
    const result = await runFoxhole(["run"]);
    expect(result.code).toBe(2);
  });
});
