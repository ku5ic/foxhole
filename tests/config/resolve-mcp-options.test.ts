import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../src/config/discover.js", () => ({
  discoverConfig: vi.fn(),
}));

import { discoverConfig } from "../../src/config/discover.js";
import { resolveMcpAuditOptions } from "../../src/config/resolve-mcp-options.js";
import { ConfigError } from "../../src/errors.js";
import type { FoxholeConfig } from "../../src/config/schema.js";
import type { DiscoveredConfig } from "../../src/config/discover.js";

const BASE_CONFIG: FoxholeConfig = {
  checks: ["perf", "a11y", "semantic", "bundle"],
  output: "markdown",
  exclude_framework: false,
};

function makeDiscovered(overrides: Partial<FoxholeConfig> = {}): DiscoveredConfig {
  return {
    config: { ...BASE_CONFIG, ...overrides },
    path: "/project/foxhole.config.json",
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(discoverConfig).mockResolvedValue(undefined);
});

describe("resolveMcpAuditOptions -- URL resolution", () => {
  it("uses url from input", async () => {
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.urls).toEqual(["https://example.com"]);
    expect(result.inputMode).toBe("url");
  });

  it("uses the urls list from input", async () => {
    const result = await resolveMcpAuditOptions({ urls: ["https://a.com", "https://b.com"] });
    expect(result.urls).toEqual(["https://a.com", "https://b.com"]);
    expect(result.inputMode).toBe("urls");
  });

  it("refuses a config that sets both url and urls, as the CLI does", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(
      makeDiscovered({ url: "https://a.com/", urls: ["https://b.com/"] }),
    );
    await expect(resolveMcpAuditOptions({})).rejects.toThrow(ConfigError);
  });

  it("falls back to url from config when input has no url", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ url: "https://config.com/" }));
    const result = await resolveMcpAuditOptions({});
    expect(result.urls).toEqual(["https://config.com/"]);
    expect(result.inputMode).toBe("url");
  });

  it("falls back to urls array from config when input has no url or urls", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(
      makeDiscovered({ urls: ["https://a.com/", "https://b.com/"] }),
    );
    const result = await resolveMcpAuditOptions({});
    expect(result.urls).toEqual(["https://a.com/", "https://b.com/"]);
    expect(result.inputMode).toBe("urls");
  });

  it("input url wins over config url", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ url: "https://config.com/" }));
    const result = await resolveMcpAuditOptions({ url: "https://input.com/" });
    expect(result.urls).toEqual(["https://input.com/"]);
  });

  it("throws ConfigError when both url and urls are in input", async () => {
    await expect(
      resolveMcpAuditOptions({ url: "https://a.com", urls: ["https://b.com"] }),
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it("throws with no-config message when no url source exists and no config was found", async () => {
    await expect(resolveMcpAuditOptions({})).rejects.toThrow(
      "No URL provided. Pass url or urls, or set one in foxhole.config.json.",
    );
  });

  it("throws with config-path message when config found but has no url or urls", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered());
    await expect(resolveMcpAuditOptions({})).rejects.toThrow(
      "/project/foxhole.config.json does not specify url or urls, and no url or urls were passed",
    );
  });
});

describe("resolveMcpAuditOptions -- checks resolution", () => {
  it("uses forcedChecks when provided, ignoring input checks", async () => {
    const result = await resolveMcpAuditOptions(
      { url: "https://example.com", checks: ["perf", "bundle"] },
      ["a11y"],
    );
    expect(result.checks).toEqual(["a11y"]);
  });

  it("uses input checks when no forcedChecks", async () => {
    const result = await resolveMcpAuditOptions({
      url: "https://example.com",
      checks: ["perf", "a11y"],
    });
    expect(result.checks).toEqual(["perf", "a11y"]);
  });

  it("falls back to config checks when no forcedChecks or input checks", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ checks: ["semantic"] }));
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.checks).toEqual(["semantic"]);
  });
});

describe("resolveMcpAuditOptions -- threshold validation", () => {
  it("throws ConfigError when input threshold is out of range", async () => {
    await expect(
      resolveMcpAuditOptions({ url: "https://example.com", threshold: 150 }),
    ).rejects.toBeInstanceOf(ConfigError);
  });

  it("throws ConfigError when input threshold is NaN", async () => {
    await expect(
      resolveMcpAuditOptions({ url: "https://example.com", threshold: NaN }),
    ).rejects.toBeInstanceOf(ConfigError);
  });
});

describe("resolveMcpAuditOptions -- other options", () => {
  it("uses threshold from input", async () => {
    const result = await resolveMcpAuditOptions({ url: "https://example.com", threshold: 80 });
    expect(result.threshold).toBe(80);
  });

  it("falls back to threshold from config", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ threshold: 90 }));
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.threshold).toBe(90);
  });

  it("input threshold overrides config threshold", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ threshold: 90 }));
    const result = await resolveMcpAuditOptions({ url: "https://example.com", threshold: 70 });
    expect(result.threshold).toBe(70);
  });

  it("applies throttling from config", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ throttling: "mobile" }));
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.throttling).toBe("mobile");
  });

  it("applies concurrency from config", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ concurrency: 3 }));
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.concurrency).toBe(3);
  });

  it("takes perf_runs from the input over the config", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ perf_runs: 5 }));
    const fromInput = await resolveMcpAuditOptions({ url: "https://example.com", perf_runs: 3 });
    const fromConfig = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(fromInput.perfRuns).toBe(3);
    expect(fromConfig.perfRuns).toBe(5);
  });

  it("refuses more perf runs than the cap", async () => {
    await expect(
      resolveMcpAuditOptions({ url: "https://example.com", perf_runs: 11 }),
    ).rejects.toThrow(ConfigError);
  });

  it("applies excludeFramework from config", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ exclude_framework: true }));
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.excludeFramework).toBe(true);
  });

  it.each([
    [
      "every target origin is listed",
      ["https://example.com/a", "https://example.com/b"],
      { "x-auth": "1" },
    ],
    ["one target origin is not listed", ["https://example.com/a", "https://evil.test/"], {}],
  ])("sends config headers only when %s in header_origins", async (_case, urls, headers) => {
    vi.mocked(discoverConfig).mockResolvedValue(
      makeDiscovered({ headers: { "x-auth": "1" }, header_origins: ["https://example.com"] }),
    );
    const result = await resolveMcpAuditOptions({ urls });
    expect(result.headers).toEqual(headers);
  });

  it("drops config headers when the config lists no header_origins", async () => {
    vi.mocked(discoverConfig).mockResolvedValue(makeDiscovered({ headers: { "x-auth": "1" } }));
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.headers).toEqual({});
  });

  it("uses defaults when no config is present", async () => {
    const result = await resolveMcpAuditOptions({ url: "https://example.com" });
    expect(result.throttling).toBe("none");
    expect(result.concurrency).toBe(1);
    expect(result.perfRuns).toBe(1);
    expect(result.excludeFramework).toBe(false);
    expect(result.threshold).toBeUndefined();
  });
});

describe("resolveMcpAuditOptions - config path", () => {
  it("rejects a config path outside the working directory without reading it", async () => {
    await expect(
      resolveMcpAuditOptions({
        url: "https://example.com",
        config: "../secrets/foxhole.config.json",
      }),
    ).rejects.toBeInstanceOf(ConfigError);
    expect(discoverConfig).not.toHaveBeenCalled();
  });

  it("rejects a file not named foxhole.config.json", async () => {
    await expect(
      resolveMcpAuditOptions({ url: "https://example.com", config: "package.json" }),
    ).rejects.toThrow("foxhole.config.json");
    expect(discoverConfig).not.toHaveBeenCalled();
  });

  it("rejects a foxhole.config.json below the working directory without reading it", async () => {
    await expect(
      resolveMcpAuditOptions({
        url: "http://169.254.169.254/",
        config: "tests/fixtures/nested-config/foxhole.config.json",
      }),
    ).rejects.toThrow(`config must be the foxhole.config.json in ${process.cwd()}`);
    expect(discoverConfig).not.toHaveBeenCalled();
  });

  it("accepts foxhole.config.json in the working directory", async () => {
    await resolveMcpAuditOptions({ url: "https://example.com", config: "foxhole.config.json" });
    expect(discoverConfig).toHaveBeenCalledWith(`${process.cwd()}/foxhole.config.json`);
  });
});
