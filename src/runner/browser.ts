import fs from "node:fs/promises";
import net from "node:net";

import { chromium, errors } from "playwright";
import type { Browser, BrowserServer, Page } from "playwright";

import { RunnerError } from "../errors.js";
import type { RunnerLog } from "./log.js";
import type { PageAction, StorageState } from "../types/index.js";

const DEFAULT_VIEWPORT = { width: 1280, height: 800 };
const NETWORK_IDLE_BUFFER_MS = 500;

// Asks the OS for a free TCP port by binding to :0 and reading back the
// assigned port. The probe closes before Chrome binds, so there is a small
// TOCTOU window; under concurrency > 1 with perf checks the existing warning
// already nudges users toward concurrency 1.
async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close(() => {
          reject(new RunnerError("Could not determine free port"));
        });
        return;
      }
      const { port } = address;
      probe.close((err) => {
        if (err) {
          reject(new RunnerError("Failed to close port probe", err));
        } else {
          resolve(port);
        }
      });
    });
    probe.on("error", (err) => {
      reject(new RunnerError("Failed to probe for free port", err));
    });
  });
}

// Lighthouse opens its own tab in the browser's default context, which a Playwright context's
// storage state never reaches, so the cookies are set there too. A session cookie (expires -1)
// goes without an expiry.
async function addDefaultContextCookies(
  browser: Browser,
  cookies: StorageState["cookies"],
): Promise<void> {
  const session = await browser.newBrowserCDPSession();
  try {
    await session.send("Storage.setCookies", {
      cookies: cookies.map(({ expires, ...cookie }) => ({
        ...cookie,
        ...(expires > 0 && { expires }),
      })),
    });
  } finally {
    await session.detach();
  }
}

// Returns the Playwright browser, the BrowserServer (needed for server.close()),
// and the Chrome CDP port that Lighthouse should connect to.
// Audited pages are untrusted content, so the sandbox stays on unless the caller turns it off,
// usually for root inside a container.
async function createBrowser(options: {
  sandbox: boolean;
  // Turns on the WebMCP API, still behind a flag in Chromium; without it Lighthouse skips its
  // WebMCP audits.
  webMcp?: boolean;
  proxyServer?: string;
  cookies?: StorageState["cookies"];
}): Promise<{
  browser: Browser;
  server: BrowserServer;
  cdpPort: number;
}> {
  const execPath = chromium.executablePath();
  try {
    await fs.access(execPath);
  } catch {
    throw new RunnerError("Chromium is not installed. Run: npx playwright install chromium");
  }

  let server: BrowserServer | undefined;
  try {
    const cdpPort = await findFreePort();
    server = await chromium.launchServer({
      headless: true,
      host: "127.0.0.1",
      chromiumSandbox: options.sandbox,
      ...(options.proxyServer !== undefined && { proxy: { server: options.proxyServer } }),
      args: [
        "--disable-dev-shm-usage",
        `--remote-debugging-port=${String(cdpPort)}`,
        ...(options.webMcp === true ? ["--enable-features=WebMCP"] : []),
        // WebRTC can send UDP around a proxy; with a guard proxy, nothing may bypass it.
        ...(options.proxyServer === undefined
          ? []
          : ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"]),
      ],
    });
    const browser = await chromium.connect(server.wsEndpoint());
    if (options.cookies !== undefined && options.cookies.length > 0) {
      await addDefaultContextCookies(browser, options.cookies);
    }
    return { browser, server, cdpPort };
  } catch (cause) {
    try {
      await server?.close();
    } catch {
      // ignore cleanup error; the original cause is what matters
    }
    throw new RunnerError("Failed to launch browser", cause);
  }
}

interface PageSetup {
  // The audited page's origin, the only one that gets the headers.
  origin: string;
  headers: Record<string, string>;
  storageState: StorageState | undefined;
  // For navigation, selector waits, and each action.
  timeoutMs: number;
}

// Headers go only to requests for the audited origin, so a third-party script or CDN request
// never carries them. Playwright applies them to every hop of a redirect chain, though, so a
// request to the audited origin that redirects to another host sends them there too.
async function sendHeadersToOrigin(page: Page, auth: PageSetup): Promise<void> {
  await page.route("**/*", (route, request) =>
    new URL(request.url()).origin === auth.origin
      ? route.continue({ headers: { ...request.headers(), ...auth.headers } })
      : route.continue(),
  );
}

async function createPage(browser: Browser, setup: PageSetup): Promise<Page> {
  try {
    // A strict page CSP would otherwise block the axe script foxhole injects.
    const page = await browser.newPage({
      viewport: DEFAULT_VIEWPORT,
      bypassCSP: true,
      ...(setup.storageState !== undefined && { storageState: setup.storageState }),
    });
    page.setDefaultTimeout(setup.timeoutMs);
    if (Object.keys(setup.headers).length > 0) await sendHeadersToOrigin(page, setup);
    return page;
  } catch (cause) {
    throw new RunnerError("Failed to create browser page", cause);
  }
}

// A page that polls or streams never goes idle; it is audited as loaded, with a warning.
async function waitForNetworkIdle(page: Page, log: RunnerLog): Promise<void> {
  try {
    await page.waitForLoadState("networkidle");
  } catch (error) {
    if (!(error instanceof errors.TimeoutError)) throw error;
    log.warn(`warning: network did not go idle on ${page.url()}; auditing the loaded page`);
  }
}

async function waitForPageReady(page: Page, log: RunnerLog): Promise<void> {
  try {
    await waitForNetworkIdle(page, log);
    await page.waitForTimeout(NETWORK_IDLE_BUFFER_MS);
  } catch (cause) {
    throw new RunnerError("Page did not reach ready state", cause);
  }
}

// A selector the audit needs that never shows errors the page, naming the selector.
async function waitForSelector(page: Page, selector: string): Promise<void> {
  try {
    await page.waitForSelector(selector);
  } catch (cause) {
    throw new RunnerError(`Waiting for ${selector} failed`, cause);
  }
}

function runAction(page: Page, step: PageAction): Promise<unknown> {
  switch (step.action) {
    case "click": {
      return page.click(step.selector);
    }
    case "fill": {
      return page.fill(step.selector, step.value);
    }
    case "wait": {
      return page.waitForSelector(step.selector);
    }
  }
}

// Errors name the action and selector, never a fill value, which may be a credential.
async function runPageActions(page: Page, actions: PageAction[]): Promise<void> {
  for (const step of actions) {
    try {
      await runAction(page, step);
    } catch (cause) {
      throw new RunnerError(`Action ${step.action} on ${step.selector} failed`, cause);
    }
  }
}

export { createBrowser, createPage, runPageActions, waitForPageReady, waitForSelector };
/**
@internal
*/
export { findFreePort };
