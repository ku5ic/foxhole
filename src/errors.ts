import { inspect, stripVTControlCharacters } from "node:util";

class FoxholeError extends Error {
  readonly code: string;
  override readonly cause?: unknown;

  constructor(message: string, code: string, cause?: unknown) {
    super(message);
    this.name = "FoxholeError";
    this.code = code;
    this.cause = cause;
  }
}

class ConfigError extends FoxholeError {
  constructor(message: string, cause?: unknown) {
    super(message, "CONFIG_ERROR", cause);
    this.name = "ConfigError";
  }
}

class RunnerError extends FoxholeError {
  constructor(message: string, cause?: unknown) {
    super(message, "RUNNER_ERROR", cause);
    this.name = "RunnerError";
  }
}

// A thrown non-Error can be any value; inspect() renders objects instead of "[object Object]".
function describeThrown(value: unknown): string {
  return typeof value === "string" ? value : inspect(value);
}

// Playwright colors its call logs, and the text lands in reports, so escape codes are dropped.
function formatErrorChain(error: unknown): string {
  if (!(error instanceof Error)) {
    return stripVTControlCharacters(describeThrown(error));
  }
  const parts: string[] = [error.message];
  const visited = new Set<Error>([error]);
  let cause: unknown = error.cause;
  while (cause !== undefined && cause !== null) {
    if (cause instanceof Error) {
      if (visited.has(cause)) break;
      visited.add(cause);
      parts.push(cause.message);
      cause = cause.cause;
    } else {
      parts.push(describeThrown(cause));
      break;
    }
  }
  return stripVTControlCharacters(parts.join(": "));
}

export { FoxholeError, ConfigError, RunnerError, formatErrorChain };
