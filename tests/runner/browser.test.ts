import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Browser, Page } from "playwright";

import {
  findFreePort,
  createBrowser,
  createPage,
  waitForPageReady,
} from "../../src/runner/browser.js";
import { errors } from "playwright";

import { RunnerError } from "../../src/errors.js";
import { fake } from "../helpers/fake.js";
import { stubLog } from "../helpers/log.js";

const { mockLaunchServer, mockConnect, mockExecPath, mockAccess } = vi.hoisted(() => ({
  mockLaunchServer:
    vi.fn<
      (options: { args: string[]; chromiumSandbox?: boolean; host?: string }) => Promise<unknown>
    >(),
  mockConnect: vi.fn(),
  mockExecPath: vi.fn(() => "/fake/chromium"),
  mockAccess: vi.fn(() => Promise.resolve()),
}));

vi.mock("playwright", () => ({
  chromium: {
    launchServer: mockLaunchServer,
    connect: mockConnect,
    executablePath: mockExecPath,
  },
  errors: { TimeoutError: class TimeoutError extends Error {} },
}));

vi.mock("node:fs/promises", () => ({
  default: { access: mockAccess },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createBrowser", () => {
  it("throws RunnerError with install instructions when Chromium executable is missing", async () => {
    mockAccess.mockRejectedValueOnce(new Error("ENOENT"));

    await expect(createBrowser({ sandbox: true })).rejects.toMatchObject({
      message: "Chromium is not installed. Run: npx playwright install chromium",
    });
    await expect(createBrowser({ sandbox: true })).rejects.toBeInstanceOf(RunnerError);
  });

  it("throws RunnerError with the original cause when chromium.launchServer rejects", async () => {
    const cause = new Error("server launch failed");
    mockLaunchServer.mockRejectedValue(cause);

    await expect(createBrowser({ sandbox: true })).rejects.toMatchObject({
      message: "Failed to launch browser",
      cause,
    });
    await expect(createBrowser({ sandbox: true })).rejects.toBeInstanceOf(RunnerError);
  });

  it("closes the server when chromium.connect rejects", async () => {
    const fakeServer = {
      wsEndpoint: vi.fn(() => "ws://127.0.0.1:9222/devtools/browser/test"),
      close: vi.fn(() => Promise.resolve()),
    };
    mockLaunchServer.mockResolvedValue(fakeServer);
    mockConnect.mockRejectedValue(new Error("connect failed"));

    await expect(createBrowser({ sandbox: true })).rejects.toBeInstanceOf(RunnerError);
    expect(fakeServer.close).toHaveBeenCalledOnce();
  });

  it("returns a numeric cdpPort and passes --remote-debugging-port to launchServer", async () => {
    const fakeServer = {
      wsEndpoint: vi.fn(() => "ws://127.0.0.1:9222/devtools/browser/test"),
      close: vi.fn(() => Promise.resolve()),
    };
    const fakeBrowser = { close: vi.fn() };
    mockLaunchServer.mockResolvedValue(fakeServer);
    mockConnect.mockResolvedValue(fakeBrowser);

    const { cdpPort } = await createBrowser({ sandbox: true });

    expect(cdpPort).toBeGreaterThan(0);
    expect(Number.isSafeInteger(cdpPort)).toBe(true);
    const launchArgs = mockLaunchServer.mock.calls[0]?.[0].args;
    expect(launchArgs).toContain(`--remote-debugging-port=${String(cdpPort)}`);
  });
});

function launchOptions(): { chromiumSandbox?: boolean; host?: string } | undefined {
  return mockLaunchServer.mock.calls[0]?.[0];
}

describe("createBrowser sandboxing", () => {
  beforeEach(() => {
    mockLaunchServer.mockResolvedValue({
      wsEndpoint: vi.fn(() => "ws://127.0.0.1:9222/devtools/browser/test"),
      close: vi.fn(() => Promise.resolve()),
    });
    mockConnect.mockResolvedValue({ close: vi.fn() });
  });

  it("keeps the Chromium sandbox on and binds the browser server to loopback by default", async () => {
    await createBrowser({ sandbox: true });

    expect(launchOptions()).toMatchObject({ chromiumSandbox: true, host: "127.0.0.1" });
  });

  it("turns the sandbox off only when asked", async () => {
    await createBrowser({ sandbox: false });

    expect(launchOptions()).toMatchObject({ chromiumSandbox: false, host: "127.0.0.1" });
  });
});

describe("findFreePort", () => {
  it("returns a positive integer", async () => {
    const port = await findFreePort();
    expect(port).toBeGreaterThan(0);
    expect(Number.isSafeInteger(port)).toBe(true);
  });

  it("returns distinct ports across concurrent calls", async () => {
    const [p1, p2] = await Promise.all([findFreePort(), findFreePort()]);
    expect(p1).not.toBe(p2);
  });
});

const NO_AUTH = {
  origin: "https://example.com",
  headers: {},
  storageState: undefined,
  timeoutMs: 30_000,
};

describe("createPage", () => {
  it("throws RunnerError with the original cause when browser.newPage rejects", async () => {
    const cause = new Error("page creation failed");
    const browser = fake<Browser>({ newPage: vi.fn().mockRejectedValue(cause) });

    await expect(createPage(browser, NO_AUTH)).rejects.toMatchObject({
      message: "Failed to create browser page",
      cause,
    });
    await expect(createPage(browser, NO_AUTH)).rejects.toBeInstanceOf(RunnerError);
  });
});

describe("waitForPageReady", () => {
  it("warns and keeps the loaded DOM when the network never goes idle", async () => {
    const log = stubLog();
    const page = fake<Page>({
      waitForLoadState: vi.fn().mockRejectedValue(new errors.TimeoutError("timed out")),
      waitForTimeout: vi.fn(() => Promise.resolve()),
      url: (): string => "https://example.com/live",
    });

    await expect(waitForPageReady(page, log)).resolves.toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("network did not go idle"));
  });

  it("throws RunnerError with the original cause when waitForLoadState rejects", async () => {
    const cause = new Error("networkidle timeout");
    const page = fake<Page>({
      waitForLoadState: vi.fn().mockRejectedValue(cause),
      waitForTimeout: vi.fn(),
    });

    await expect(waitForPageReady(page, stubLog())).rejects.toMatchObject({
      message: "Page did not reach ready state",
      cause,
    });
    await expect(waitForPageReady(page, stubLog())).rejects.toBeInstanceOf(RunnerError);
  });
});
