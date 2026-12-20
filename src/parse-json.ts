import fs from "node:fs/promises";

import type { z } from "zod";

import { ConfigError } from "./errors.js";

// A file with one mistake per finding gives thousands of issues; the first few show the pattern.
const MAX_LISTED_ISSUES = 5;

interface ReadJsonMessages {
  notFound: string;
  notJson: string;
  invalid: (issues: string) => string;
}

// workaround: zod 4.6.7 collects an array's issues with push(...issues), which overflows the stack
// once one file yields a few hundred thousand issues (20,000 broken findings). No upstream issue
// was found; drop this once zod collects issues without spreading them.
function safeParseBounded<T extends z.ZodType>(
  schema: T,
  value: unknown,
  messages: ReadJsonMessages,
): z.ZodSafeParseResult<z.infer<T>> {
  try {
    return schema.safeParse(value);
  } catch (cause) {
    if (!(cause instanceof RangeError)) throw cause;
    throw new ConfigError(messages.invalid("too many problems to list"), cause);
  }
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

  const result = safeParseBounded(schema, parsed, messages);
  if (!result.success) {
    const { issues: allIssues } = result.error;
    const listed = allIssues
      .slice(0, MAX_LISTED_ISSUES)
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    const more = allIssues.length - listed.length;
    const issues = [...listed, ...(more > 0 ? [`and ${String(more)} more`] : [])].join("; ");
    throw new ConfigError(messages.invalid(issues));
  }
  return result.data;
}

export { readJsonFile };
