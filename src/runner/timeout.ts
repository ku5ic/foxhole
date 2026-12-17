import { RunnerError } from "../errors.js";

async function withTimeout<T>(work: Promise<T>, timeoutMs: number, engine: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new RunnerError(`${engine} did not finish within ${String(timeoutMs / 1000)} s`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export { withTimeout };
