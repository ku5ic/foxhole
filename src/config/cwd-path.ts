import fs from "node:fs/promises";
import path from "node:path";

import { ConfigError } from "../errors.js";

function isInside(directory: string, target: string): boolean {
  const relative = path.relative(directory, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

// An agent chooses these paths, so each must sit inside the working directory, checked again
// after symlinks resolve. `what` names the input in the errors.
async function resolvePathInsideCwd(requested: string, what: string): Promise<string> {
  const cwd = process.cwd();
  const resolved = path.resolve(cwd, requested);
  const rejection = new ConfigError(`${what} must be inside ${cwd}`);
  if (!isInside(cwd, resolved)) throw rejection;

  let real: string;
  try {
    real = await fs.realpath(resolved);
  } catch (cause) {
    throw new ConfigError(`${what} not found: ${requested}`, cause);
  }
  if (!isInside(await fs.realpath(cwd), real)) throw rejection;
  return resolved;
}

export { resolvePathInsideCwd };
