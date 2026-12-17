import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import url from "node:url";

import { z } from "zod";

const packageVersionSchema = z.object({ version: z.string() });

function readPackageJsonVersion(packageJsonPath: string): string {
  try {
    const raw = fs.readFileSync(packageJsonPath, "utf8");
    const parsed = packageVersionSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.version : "unknown";
  } catch {
    return "unknown";
  }
}

// Installed versions cannot change while the process runs, so each is read once.
const versions = new Map<string, string>();

function cachedVersion(name: string, read: () => string): string {
  const known = versions.get(name);
  if (known !== undefined) return known;
  const version = read();
  versions.set(name, version);
  return version;
}

function readFoxholeVersion(): string {
  return cachedVersion("foxhole", () => {
    const dir = path.dirname(url.fileURLToPath(import.meta.url));
    return readPackageJsonVersion(path.resolve(dir, "..", "package.json"));
  });
}

// Resolved the way Node resolves imports, so a hoisted install finds the package beside foxhole.
function readDependencyVersion(name: string): string {
  return cachedVersion(name, () => {
    try {
      return readPackageJsonVersion(createRequire(import.meta.url).resolve(`${name}/package.json`));
    } catch {
      return "unknown";
    }
  });
}

export { readFoxholeVersion, readDependencyVersion };
/**
@internal
*/
export { readPackageJsonVersion };
