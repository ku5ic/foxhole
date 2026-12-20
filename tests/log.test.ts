import { afterEach, describe, expect, it, vi } from "vitest";

import { createStderrLogger } from "../src/log.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function linesWritten(options: { quiet: boolean; debug: boolean }): unknown[] {
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const log = createStderrLogger(options);
  log.progress("Auditing https://example.com");
  log.warn("failed https://example.com: down");
  log.debug("catalog gap: ruleId=x");
  return stderr.mock.calls.map((args) => args[0]);
}

describe("createStderrLogger", () => {
  it("drops progress under quiet and keeps warnings", () => {
    expect(linesWritten({ quiet: true, debug: false })).toEqual([
      "[foxhole] failed https://example.com: down\n",
    ]);
  });

  it("writes progress and warnings when not quiet", () => {
    expect(linesWritten({ quiet: false, debug: false })).toEqual([
      "[foxhole] Auditing https://example.com\n",
      "[foxhole] failed https://example.com: down\n",
    ]);
  });

  it("writes debug lines only when debug is on", () => {
    expect(linesWritten({ quiet: true, debug: true })).toEqual([
      "[foxhole] failed https://example.com: down\n",
      "[foxhole:debug] catalog gap: ruleId=x\n",
    ]);
  });
});
