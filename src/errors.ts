import { inspect } from "node:util";

class FoxholeError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "FoxholeError";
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

class NetworkError extends FoxholeError {
  constructor(message: string, cause?: unknown) {
    super(message, "NETWORK_ERROR", cause);
    this.name = "NetworkError";
  }
}

class ReportError extends FoxholeError {
  constructor(message: string, cause?: unknown) {
    super(message, "REPORT_ERROR", cause);
    this.name = "ReportError";
  }
}

type Result<T, E extends FoxholeError = FoxholeError> =
  { ok: true; value: T } | { ok: false; error: E };

function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}

function err<E extends FoxholeError>(error: E): Result<never, E> {
  return { ok: false, error };
}

// A thrown non-Error can be any value; inspect() renders objects instead of "[object Object]".
function describeThrown(value: unknown): string {
  return typeof value === "string" ? value : inspect(value);
}

function formatErrorChain(error: unknown): string {
  if (!(error instanceof Error)) {
    return describeThrown(error);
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
  return parts.join(": ");
}

export {
  FoxholeError,
  ConfigError,
  RunnerError,
  NetworkError,
  ReportError,
  ok,
  err,
  formatErrorChain,
};
export type { Result };
