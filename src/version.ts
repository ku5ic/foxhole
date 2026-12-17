import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import url from "node:url";

function readPackageJsonVersion(packageJsonPath: string): string {
  try {
    const raw = fs.readFileSync(packageJsonPath, "utf8");
    const v = (JSON.parse(raw) as Record<string, unknown>)["version"];
    return typeof v === "string" ? v : "unknown";
  } catch {
    return "unknown";
  }
}

function readFoxholeVersion(): string {
  const dir = path.dirname(url.fileURLToPath(import.meta.url));
  return readPackageJsonVersion(path.resolve(dir, "..", "package.json"));
}

// Resolved the way Node resolves imports, so a hoisted install finds the package beside foxhole.
function readDependencyVersion(name: string): string {
  try {
    return readPackageJsonVersion(createRequire(import.meta.url).resolve(`${name}/package.json`));
  } catch {
    return "unknown";
  }
}

export { readFoxholeVersion, readDependencyVersion };
/**
@internal
*/
export { readPackageJsonVersion };
