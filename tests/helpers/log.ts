import { vi } from "vitest";

import type { RunnerLog } from "../../src/runner/log.js";

// A logger whose calls a test reads, in place of spying on stderr.
function stubLog(): { [K in keyof RunnerLog]: ReturnType<typeof vi.fn<RunnerLog[K]>> } {
  return { progress: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

export { stubLog };
