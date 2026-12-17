import type { RunnerLog } from "./runner/log.js";

interface StderrLoggerOptions {
  quiet: boolean;
  debug: boolean;
}

function writeLine(line: string): void {
  process.stderr.write(`${line}\n`);
}

// Every line goes to stderr, so stdout carries only the report.
function createStderrLogger(options: StderrLoggerOptions): RunnerLog {
  return {
    progress: (message): void => {
      if (!options.quiet) writeLine(`[foxhole] ${message}`);
    },
    warn: (message): void => {
      writeLine(`[foxhole] ${message}`);
    },
    debug: (message): void => {
      if (options.debug) writeLine(`[foxhole:debug] ${message}`);
    },
  };
}

export { createStderrLogger };
