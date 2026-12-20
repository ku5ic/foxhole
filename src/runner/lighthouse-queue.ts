import { runLighthouse } from "./lighthouse.js";
import type { LighthouseCheck, LighthouseRunnerResult } from "./lighthouse.js";
import { withTimeout } from "./timeout.js";
import type { ThrottlingPreset } from "../types/index.js";

interface QueuedLighthouseOptions {
  checks: LighthouseCheck[];
  throttling: ThrottlingPreset;
  runs: number;
  headers: Record<string, string>;
}

// Lighthouse uses process-global performance.mark()/clearMarks() internally.
// Two concurrent Lighthouse runs in the same Node.js process stomp each other's
// named marks, producing "mark not found" errors. This queue serializes them.
async function settled(promise: Promise<unknown>): Promise<void> {
  try {
    await promise;
  } catch {
    // The task's own caller receives the rejection; the queue only waits for it.
  }
}

// Runs tasks one at a time, in call order. A failed task does not block the next.
function createSerialQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<void> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const previous = tail;
    const run = (async (): Promise<T> => {
      await previous;
      return task();
    })();
    tail = settled(run);
    return run;
  };
}

// Lighthouse's allowance per run covers its own page load (45 s by default) plus a throttled
// run, so one hung call cannot stall the queue every page shares.
const LIGHTHOUSE_TIMEOUT_MS = 180_000;

// How much longer a run past its timeout holds the queue, unless it settles first: a slow run
// then never overlaps the next, while a hung one still frees the queue.
const LIGHTHOUSE_SLOT_GRACE_MS = 60_000;

const enqueueLighthouse = createSerialQueue();

// The timeout starts with the run, not the wait for a turn, and the caller gets its rejection on
// time; the queue slot waits for the run itself, up to the grace period. The run is boxed so the
// started promise resolves when it starts, not when it settles.
async function runLighthouseQueued(
  url: string,
  cdpPort: number,
  options: QueuedLighthouseOptions,
): Promise<LighthouseRunnerResult> {
  const timeoutMs = LIGHTHOUSE_TIMEOUT_MS * options.runs;
  const started = Promise.withResolvers<{ run: Promise<LighthouseRunnerResult> }>();
  void enqueueLighthouse(async () => {
    const run = runLighthouse(url, cdpPort, {
      checks: options.checks,
      throttling: options.throttling,
      runCount: options.runs,
      extraHeaders: options.headers,
    });
    started.resolve({ run });
    await settled(withTimeout(run, timeoutMs + LIGHTHOUSE_SLOT_GRACE_MS, "Lighthouse"));
  });
  const { run } = await started.promise;
  return withTimeout(run, timeoutMs, "Lighthouse");
}

export { runLighthouseQueued };
