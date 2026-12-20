import { readJsonFile } from "../parse-json.js";
import { foxholeConfigSchema } from "./schema.js";
import type { FoxholeConfig } from "./schema.js";

async function loadConfig(configPath: string): Promise<FoxholeConfig> {
  return readJsonFile(configPath, foxholeConfigSchema, {
    notFound: `Configuration file not found: ${configPath}`,
    notJson: `Failed to parse config file: ${configPath}`,
    invalid: (issues) => `Invalid configuration: ${issues}`,
  });
}

export { loadConfig };
