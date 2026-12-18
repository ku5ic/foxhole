import type { SourceMapsMode } from "../types/index.js";

// Where the runner reports what it does; the caller decides what is shown and where.
interface RunnerLog {
  // Steps of a run, which --quiet hides.
  progress: (message: string) => void;
  // Problems the run continues past, always shown.
  warn: (message: string) => void;
  // Detail for FOXHOLE_DEBUG=1.
  debug: (message: string) => void;
}

// Where a source map or source location that can't be used is reported: each one is a warning
// under --source-maps on, and debug detail under auto.
function sourceMapReport(log: RunnerLog, mode: SourceMapsMode): (message: string) => void {
  return mode === "on" ? log.warn : log.debug;
}

export { sourceMapReport };
export type { RunnerLog };
