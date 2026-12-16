import type { z } from "zod";

import { ConfigError } from "./errors.js";

interface ParseMessages {
  notJson: string;
  invalid: (issues: string) => string;
}

// JSON text in, schema-checked value out; every failure is a ConfigError.
function parseJsonWithSchema<T extends z.ZodType>(
  raw: string,
  schema: T,
  messages: ParseMessages,
): z.infer<T> {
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

export { parseJsonWithSchema };
