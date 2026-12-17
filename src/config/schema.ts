import { z } from "zod";

import { MAX_PERF_RUNS } from "./defaults.js";
import { outputFormatSchema, throttlingPresetSchema } from "../types/schema.js";

const foxholeConfigSchema = z
  .object({
    url: z.url().optional(),
    urls: z.array(z.string()).optional(),
    checks: z
      .array(z.enum(["perf", "a11y", "semantic", "bundle"]))
      .optional()
      .default(["perf", "a11y", "semantic", "bundle"]),
    output: outputFormatSchema.optional().default("markdown"),
    throttling: throttlingPresetSchema.optional(),
    concurrency: z.number().int().min(1).optional(),
    perf_runs: z.number().int().min(1).max(MAX_PERF_RUNS).optional(),
    out: z.string().optional(),
    threshold: z.number().min(0).max(100).optional(),
    exclude_framework: z.boolean().optional().default(false),
    // Lets MCP audits reach private and link-local addresses, which they refuse by default.
    allow_private_network: z.boolean().optional(),
  })
  // Rejects unknown keys so typos in config files surface as errors rather than silently being ignored.
  .strict();

type FoxholeConfig = z.infer<typeof foxholeConfigSchema>;

export { foxholeConfigSchema };
export type { FoxholeConfig };
