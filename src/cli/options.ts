import type { CliAuditInput } from "../config/resolve-cli-options.js";

export type RunOptions = CliAuditInput & { quiet?: boolean };
