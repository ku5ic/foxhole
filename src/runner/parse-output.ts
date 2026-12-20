import type { z } from "zod";

import { RunnerError } from "../errors.js";

// Engine output is checked where it enters; the first issue names where the shape broke.
function parseEngineOutput<T extends z.ZodType>(schema: T, raw: unknown, what: string): z.infer<T> {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const detail = issue ? `${issue.path.join(".") || "root"}: ${issue.message}` : "unknown";
  throw new RunnerError(`Unexpected ${what} shape: ${detail}`);
}

export { parseEngineOutput };
