import fs from "node:fs/promises";
import path from "node:path";

import { ConfigError } from "../errors.js";
import { parseJsonWithSchema } from "../parse-json.js";
import { storageStateSchema } from "../types/schema.js";
import type { DiscoveredConfig } from "./discover.js";
import type { StorageState } from "../types/index.js";

interface AuthFlags {
  header?: string[] | undefined;
  storageState?: string | undefined;
}

interface ResolvedAuth {
  headers: Record<string, string>;
  storageState: StorageState | undefined;
}

// RFC 9110 token characters. Errors never quote a header, since its value may be a credential.
const HEADER_NAME = /^[\w!#$%&'*+.^`|~-]+$/;
const HEADER_VALUE_BREAK = /[\r\n\0]/;

function parseHeaderFlag(raw: string): [string, string] {
  const colon = raw.indexOf(":");
  if (colon <= 0) throw new ConfigError("--header must be name:value");
  return [raw.slice(0, colon).trim(), raw.slice(colon + 1).trim()];
}

function validateHeaders(entries: [string, string][]): Record<string, string> {
  for (const [name, value] of entries) {
    if (!HEADER_NAME.test(name)) throw new ConfigError("A header name is not a valid HTTP token");
    if (name.toLowerCase() === "cookie") {
      throw new ConfigError("Pass cookies with --storage-state, not a Cookie header");
    }
    if (HEADER_VALUE_BREAK.test(value)) {
      throw new ConfigError(`The ${name} header value has a line break or NUL in it`);
    }
  }
  return Object.fromEntries(entries);
}

async function readStorageState(filePath: string): Promise<StorageState> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (cause) {
    throw new ConfigError(`Storage state file not found: ${filePath}`, cause);
  }
  return parseJsonWithSchema(raw, storageStateSchema, {
    notJson: `Failed to parse storage state file: ${filePath}`,
    invalid: (issues) => `Invalid storage state file at ${filePath}: ${issues}`,
  });
}

// Flags replace the config's values; a config's storage_state is relative to the config file.
function storageStatePath(
  flags: AuthFlags,
  discovered: DiscoveredConfig | undefined,
): string | undefined {
  if (flags.storageState !== undefined) return flags.storageState;
  const fromConfig = discovered?.config.storage_state;
  return fromConfig === undefined || discovered === undefined
    ? undefined
    : path.resolve(path.dirname(discovered.path), fromConfig);
}

async function resolveAuth(
  flags: AuthFlags,
  discovered: DiscoveredConfig | undefined,
): Promise<ResolvedAuth> {
  const headerEntries =
    flags.header === undefined
      ? Object.entries(discovered?.config.headers ?? {})
      : flags.header.map((raw) => parseHeaderFlag(raw));
  const statePath = storageStatePath(flags, discovered);
  return {
    headers: validateHeaders(headerEntries),
    storageState: statePath === undefined ? undefined : await readStorageState(statePath),
  };
}

export { resolveAuth };
