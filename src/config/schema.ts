import { z } from "zod";

import {
  DEFAULT_CHECKS,
  DEFAULT_EXCLUDE_FRAMEWORK,
  DEFAULT_OUTPUT,
  MAX_PERF_RUNS,
} from "./defaults.js";
import {
  checkCategorySchema,
  outputFormatSchema,
  pageActionSchema,
  sourceMapsModeSchema,
  throttlingPresetSchema,
} from "../types/schema.js";

const foxholeConfigSchema = z
  .object({
    url: z.url().optional(),
    urls: z.array(z.string()).optional(),
    checks: z.array(checkCategorySchema).optional().default(DEFAULT_CHECKS),
    output: outputFormatSchema.optional().default(DEFAULT_OUTPUT),
    throttling: throttlingPresetSchema.optional(),
    concurrency: z.number().int().min(1).optional(),
    perf_runs: z.number().int().min(1).max(MAX_PERF_RUNS).optional(),
    out: z.string().optional(),
    threshold: z.number().min(0).max(100).optional(),
    exclude_framework: z.boolean().optional().default(DEFAULT_EXCLUDE_FRAMEWORK),
    source_maps: sourceMapsModeSchema.optional(),
    // Lets MCP audits reach private and link-local addresses, which they refuse by default.
    allow_private_network: z.boolean().optional(),
    // Sent with every request to the audited origin, and by Lighthouse to every host.
    headers: z.record(z.string(), z.string()).optional(),
    // Origins MCP audits may send `headers` to; an agent picks MCP targets, so others get none.
    header_origins: z.array(z.url()).optional(),
    // A Playwright storage state file, relative to this config file.
    storage_state: z.string().optional(),
    // A selector every page must show before checks run.
    wait_for: z.string().optional(),
    // Milliseconds allowed for navigation, wait_for, and each action.
    wait_timeout: z.number().int().min(1).optional(),
    // Steps run on a page before its checks, keyed by the url or urls entry as written.
    actions: z.record(z.string(), z.array(pageActionSchema)).optional(),
  })
  // Rejects unknown keys so typos in config files surface as errors rather than silently being ignored.
  .strict()
  // Checked here, not per run: a target flag replaces url and urls, and the actions then go unused.
  .superRefine((config, context) => {
    const targets = new Set([config.url, ...(config.urls ?? [])]);
    const keys = Object.keys(config.actions ?? {});
    for (const target of keys) {
      if (targets.has(target)) continue;
      context.addIssue({
        code: "custom",
        message: `actions names "${target}", which is not in url or urls`,
        path: ["actions", target],
      });
    }
  });

type FoxholeConfig = z.infer<typeof foxholeConfigSchema>;

export { foxholeConfigSchema };
export type { FoxholeConfig };
