import fs from "node:fs/promises";

import type { z } from "zod";

import { ConfigError } from "./errors.js";

interface ReadJsonMessages {
  notFound: string;
  notJson: string;
  invalid: (issues: string) => string;
}

// A JSON file in, a schema-checked value out; every failure is a ConfigError.
async function readJsonFile<T extends z.ZodType>(
  filePath: string,
  schema: T,
  messages: ReadJsonMessages,
): Promise<z.infer<T>> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (cause) {
    throw new ConfigError(messages.notFound, cause);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (cause) {
    throw new ConfigError(messages.notJson, cause);
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new ConfigError(messages.invalid(issues));
  }
  return result.data;
}

export { readJsonFile };
