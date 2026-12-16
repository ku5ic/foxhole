import { z } from "zod";

import { MAX_PERF_RUNS } from "../config/defaults.js";
import { checkCategorySchema } from "../types/schema.js";

// Inputs the audit tools share, each described for the agent choosing its arguments.
const auditTargetInput = {
  url: z.url().optional().describe("One page to audit. Mutually exclusive with urls."),
  urls: z
    .array(z.string())
    .min(1)
    .optional()
    .describe("Pages to audit, as absolute URLs. Mutually exclusive with url."),
  config: z
    .string()
    .optional()
    .describe("Path to a foxhole.config.json inside the server's working directory."),
};

const perfRunsInput = z
  .number()
  .int()
  .min(1)
  .max(MAX_PERF_RUNS)
  .optional()
  .describe(`Lighthouse runs per page, 1 to ${String(MAX_PERF_RUNS)}; the median run is reported.`);

const checksInput = z
  .array(checkCategorySchema)
  .min(1)
  .optional()
  .describe("Checks to run. Defaults to the config's checks, else all four.");

const thresholdInput = z
  .number()
  .min(0)
  .max(100)
  .optional()
  .describe("Score below which the report is marked as not passed.");

export { auditTargetInput, checksInput, perfRunsInput, thresholdInput };
