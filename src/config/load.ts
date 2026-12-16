import fs from "node:fs/promises";

import { ConfigError } from "../errors.js";
import { parseJsonWithSchema } from "../parse-json.js";
import { foxholeConfigSchema } from "./schema.js";
import type { FoxholeConfig } from "./schema.js";

async function loadConfig(configPath: string): Promise<FoxholeConfig> {
  let raw: string;
  try {
    raw = await fs.readFile(configPath, "utf8");
  } catch (cause) {
    throw new ConfigError(`Configuration file not found: ${configPath}`, cause);
  }

  return parseJsonWithSchema(raw, foxholeConfigSchema, {
    notJson: `Failed to parse config file: ${configPath}`,
    invalid: (issues) => `Invalid configuration: ${issues}`,
  });
}

export { loadConfig };
