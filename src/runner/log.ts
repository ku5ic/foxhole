// Where the runner reports what it does; the caller decides what is shown and where.
interface RunnerLog {
  // Steps of a run, which --quiet hides.
  progress: (message: string) => void;
  // Problems the run continues past, always shown.
  warn: (message: string) => void;
  // Detail for FOXHOLE_DEBUG=1.
  debug: (message: string) => void;
}

export type { RunnerLog };
