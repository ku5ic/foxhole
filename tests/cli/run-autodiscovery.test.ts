import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { MockInstance } from "vitest";

import { ConfigError } from "../../src/errors.js";
import { handleRun } from "../../src/cli/commands/run.js";
import { loadConfig } from "../../src/config/load.js";
import { buildAuditReport } from "../../src/audit/index.js";
import { emptyReport } from "../helpers/reports.js";
import type { FoxholeConfig } from "../../src/config/schema.js";

vi.mock(import("../../src/audit/index.js"), async (importOriginal) => ({
  ...(await importOriginal()),
  buildAuditReport: vi.fn(),
}));

vi.mock("../../src/config/load.js", () => ({
  loadConfig: vi.fn().mockResolvedValue({
    checks: ["a11y"],
    output: "markdown",
    exclude_framework: false,
  }),
}));

// Make fs.access resolve (file appears to exist) so loadConfigForRun picks up the cwd config.
// Only access and writeFile are used by run.ts; other fs functions are not needed here.
vi.mock("node:fs/promises", () => ({
  default: {
    access: vi.fn().mockResolvedValue(null),
    writeFile: vi.fn().mockResolvedValue(null),
  },
  access: vi.fn().mockResolvedValue(null),
  writeFile: vi.fn().mockResolvedValue(null),
}));

let stderrSpy: MockInstance;

beforeEach(() => {
  // CI runs these tests inside GitHub Actions; keep its annotations out of them.
  vi.stubEnv("GITHUB_ACTIONS", "");
  vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  stderrSpy = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("process.exit called");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

// Loads a config holding fields on top of the defaults, and resolves the audit with an empty report.
function useConfig(fields: Partial<FoxholeConfig>): void {
  vi.mocked(loadConfig).mockResolvedValue({
    checks: ["a11y", "perf", "semantic", "bundle"],
    output: "markdown",
    exclude_framework: false,
    ...fields,
  });
  vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());
}

describe("handleRun config auto-discovery", () => {
  it("picks up foxhole.config.json in cwd when --config is not set", async () => {
    vi.mocked(buildAuditReport).mockResolvedValue(emptyReport());

    await handleRun({ url: "https://example.com" });

    // The mocked loadConfig returns { checks: ["a11y"] }.
    // The resolver uses that as the checks value since --checks is not set.
    expect(buildAuditReport).toHaveBeenCalledWith(expect.objectContaining({ checks: ["a11y"] }));
  });
});

describe("handleRun config-supplied URLs", () => {
  it("uses urls array from config when --urls is not passed", async () => {
    useConfig({ urls: ["https://example.com/", "https://example.com/about"] });

    await handleRun({ config: "/fake/foxhole.config.json" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: ["https://example.com/", "https://example.com/about"],
        inputMode: "urls",
      }),
    );
  });

  it("lets --url win over the config's urls, as MCP input does", async () => {
    useConfig({ urls: ["https://config.example/"] });

    await handleRun({ config: "/fake/foxhole.config.json", url: "https://flag.example/" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://flag.example/"], inputMode: "url" }),
    );
  });

  it("uses url from config when --url is not passed", async () => {
    useConfig({ url: "https://example.com/" });

    await handleRun({ config: "/fake/foxhole.config.json" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: ["https://example.com/"],
        inputMode: "url",
      }),
    );
  });

  it("CLI --url overrides url from config", async () => {
    useConfig({ url: "https://config.example.com/" });

    await handleRun({ url: "https://cli.example.com/", config: "/fake/foxhole.config.json" });

    expect(buildAuditReport).toHaveBeenCalledWith(
      expect.objectContaining({ urls: ["https://cli.example.com/"] }),
    );
  });

  it("throws ConfigError when config has no urls and no CLI flag is provided", async () => {
    vi.mocked(loadConfig).mockResolvedValue({
      checks: ["a11y"],
      output: "markdown",
      exclude_framework: false,
    });

    const p = handleRun({ config: "/fake/foxhole.config.json" });
    await expect(p).rejects.toThrow(ConfigError);
    await expect(p).rejects.toThrow(
      "/fake/foxhole.config.json does not specify url or urls, and no --url, --urls, or --build flag was given",
    );
  });

  it("writes Using config to stderr when a config file is loaded", async () => {
    useConfig({ url: "https://example.com/" });

    await handleRun({ config: "/fake/foxhole.config.json" });

    expect(stderrSpy).toHaveBeenCalledWith("Using config: /fake/foxhole.config.json\n");
  });

  it.each([
    ["an invalid flag", { checks: "foo" }],
    ["no target", {}],
  ])("writes Using config before failing on %s", async (_case, flags) => {
    useConfig({});

    await expect(handleRun({ config: "/fake/foxhole.config.json", ...flags })).rejects.toThrow(
      ConfigError,
    );
    expect(stderrSpy).toHaveBeenCalledWith("Using config: /fake/foxhole.config.json\n");
  });

  it("propagates ConfigError when the explicit --config file cannot be loaded", async () => {
    vi.mocked(loadConfig).mockRejectedValue(new Error("Configuration file not found"));

    await expect(handleRun({ config: "/nonexistent/foxhole.config.json" })).rejects.toThrow(
      "Configuration file not found",
    );
  });

  it("suppresses Using config line under --quiet", async () => {
    useConfig({ url: "https://example.com/" });

    await handleRun({ config: "/fake/foxhole.config.json", quiet: true });

    const calls = stderrSpy.mock.calls.map((c) => String(c[0]));
    expect(calls.every((line) => !line.startsWith("Using config:"))).toBe(true);
  });
});
