import { Command } from "commander";
import { describe, expect, it } from "vitest";

import { registerRunCommand } from "../../src/cli/commands/run.js";

// The run command's parsed options for argv, with its action replaced so nothing runs.
async function parseRun(argv: string[]): Promise<Record<string, unknown>> {
  const program = new Command().exitOverride();
  registerRunCommand(program);
  const run = program.commands.find((command) => command.name() === "run");
  if (!run) throw new Error("run command not registered");
  run.action(() => undefined);
  await program.parseAsync(["run", ...argv], { from: "user" });
  return run.opts();
}

describe("run command numeric flags", () => {
  it.each([
    [
      "a repeated flag keeps the last value",
      ["--concurrency", "4", "--concurrency", "9"],
      "concurrency",
      9,
    ],
    ["a fraction stays a fraction for the validator", ["--concurrency", "1.5"], "concurrency", 1.5],
    ["trailing text is not a number", ["--wait-timeout", "5000abc"], "waitTimeout", NaN],
    ["an empty value is not a number", ["--max-urls", ""], "maxUrls", NaN],
    ["a threshold parses as a number", ["--threshold", "80.5"], "threshold", 80.5],
  ])("%s", async (_case, argv, key, expected) => {
    const options = await parseRun(argv);
    expect(options[key]).toBe(expected);
  });
});
