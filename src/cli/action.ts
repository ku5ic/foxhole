import { FoxholeError, formatErrorChain } from "../errors.js";

// Runs a command handler. A number it returns becomes the exit code; any throw exits 2.
async function runAction(handler: () => Promise<unknown>): Promise<void> {
  try {
    const result = await handler();
    if (typeof result === "number") process.exit(result);
  } catch (error) {
    process.stderr.write(
      error instanceof FoxholeError
        ? `Error: ${error.message}\n`
        : `Unexpected error: ${formatErrorChain(error)}\n`,
    );
    process.exit(2);
  }
}

export { runAction };
