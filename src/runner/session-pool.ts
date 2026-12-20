import { formatErrorChain } from "../errors.js";
import { createBrowser } from "./browser.js";
import { startNetworkGuard } from "./network-guard.js";
import type { RunnerLog } from "./log.js";
import type { BrowserSession, RunnerOptions } from "./options.js";

interface SessionPool {
  acquire: (worker: number) => Promise<BrowserSession>;
  closeAll: () => Promise<void>;
}

// A Chromium for one worker, behind the network guard when private destinations are refused.
async function openSession(options: RunnerOptions): Promise<BrowserSession> {
  const guard = options.blockPrivateNetwork ? await startNetworkGuard(options.urls) : undefined;
  try {
    const { browser, server, cdpPort } = await createBrowser({
      sandbox: options.sandbox,
      webMcp: options.checks.includes("agentic"),
      ...(guard !== undefined && { proxyServer: guard.url }),
      cookies: options.storageState?.cookies ?? [],
    });
    const close = async (): Promise<void> => {
      try {
        await browser.close();
      } finally {
        try {
          await server.close();
        } finally {
          await guard?.close();
        }
      }
    };
    return { browser, cdpPort, close };
  } catch (error) {
    await guard?.close();
    throw error;
  }
}

// A failed cleanup is reported and does not discard the pages already audited.
async function closeSession(session: BrowserSession, log: RunnerLog): Promise<void> {
  try {
    await session.close();
  } catch (error) {
    log.warn(`warning: browser cleanup failed: ${formatErrorChain(error)}`);
  }
}

// One browser per worker, reused for each of its pages and relaunched if it disconnects, so a
// crash on one page does not fail the worker's later pages.
function createSessionPool(options: RunnerOptions): SessionPool {
  const sessions = new Map<number, BrowserSession>();
  return {
    acquire: async (worker): Promise<BrowserSession> => {
      const current = sessions.get(worker);
      if (current?.browser.isConnected() === true) return current;
      sessions.delete(worker);
      if (current !== undefined) await closeSession(current, options.log);
      const session = await openSession(options);
      sessions.set(worker, session);
      return session;
    },
    closeAll: async (): Promise<void> => {
      await Promise.all(sessions.values().map((session) => closeSession(session, options.log)));
    },
  };
}

export { createSessionPool };
