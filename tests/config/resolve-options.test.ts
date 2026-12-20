import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveRunOptions } from "../../src/config/resolve-options.js";
import { foxholeConfigSchema } from "../../src/config/schema.js";
import { ConfigError } from "../../src/errors.js";

describe("resolveRunOptions - concurrency", () => {
  it("defaults to 1 when neither flag nor config provide a value", () => {
    const result = resolveRunOptions({});
    expect(result.concurrency).toBe(1);
  });

  it("uses the flag value when provided", () => {
    const result = resolveRunOptions({ concurrency: 4 });
    expect(result.concurrency).toBe(4);
  });

  it("uses the config value when the flag is absent", () => {
    const result = resolveRunOptions({}, foxholeConfigSchema.parse({ concurrency: 3 }));
    expect(result.concurrency).toBe(3);
  });

  it("flag takes priority over the config value", () => {
    const result = resolveRunOptions(
      { concurrency: 2 },
      foxholeConfigSchema.parse({ concurrency: 5 }),
    );
    expect(result.concurrency).toBe(2);
  });

  it("throws ConfigError for concurrency 0", () => {
    expect(() => resolveRunOptions({ concurrency: 0 })).toThrow(ConfigError);
  });

  it("throws ConfigError for a negative integer", () => {
    expect(() => resolveRunOptions({ concurrency: -1 })).toThrow(ConfigError);
  });

  it("throws ConfigError for a non-integer value", () => {
    expect(() => resolveRunOptions({ concurrency: 1.5 })).toThrow(ConfigError);
  });
});

describe("resolveRunOptions - perfRuns", () => {
  it("defaults to one run", () => {
    expect(resolveRunOptions({}).perfRuns).toBe(1);
  });

  it("takes the flag over the config value", () => {
    const config = foxholeConfigSchema.parse({ perf_runs: 5 });
    expect(resolveRunOptions({ perfRuns: 3 }, config).perfRuns).toBe(3);
    expect(resolveRunOptions({}, config).perfRuns).toBe(5);
  });

  it.each([0, 11, 2.5])("throws ConfigError for %s runs", (perfRuns) => {
    expect(() => resolveRunOptions({ perfRuns })).toThrow(ConfigError);
  });
});

describe("resolveRunOptions - excludeFramework", () => {
  it("defaults to false when neither flag nor config provide a value", () => {
    const result = resolveRunOptions({});
    expect(result.excludeFramework).toBe(false);
  });

  it("uses the flag value when provided", () => {
    const result = resolveRunOptions({ excludeFramework: true });
    expect(result.excludeFramework).toBe(true);
  });

  it("uses the config value when the flag is absent", () => {
    const result = resolveRunOptions({}, foxholeConfigSchema.parse({ exclude_framework: true }));
    expect(result.excludeFramework).toBe(true);
  });

  it("flag takes priority over the config value", () => {
    const result = resolveRunOptions(
      { excludeFramework: false },
      foxholeConfigSchema.parse({ exclude_framework: true }),
    );
    expect(result.excludeFramework).toBe(false);
  });
});

describe("resolveRunOptions - defaults", () => {
  it("uses default checks when none are provided", () => {
    const result = resolveRunOptions({});
    expect(result.checks).toEqual(["perf", "a11y", "semantic", "bundle"]);
  });

  it("uses default outputFormat when none is provided", () => {
    const result = resolveRunOptions({});
    expect(result.outputFormat).toBe("markdown");
  });

  it("uses default throttling when none is provided", () => {
    const result = resolveRunOptions({});
    expect(result.throttling).toBe("none");
  });

  it("threshold is undefined when not provided", () => {
    const result = resolveRunOptions({});
    expect(result.threshold).toBeUndefined();
  });

  it("out is undefined when not provided", () => {
    const result = resolveRunOptions({});
    expect(result.out).toBeUndefined();
  });
});

describe("resolveRunOptions - outputFormat", () => {
  it.each(["markdown", "json", "sarif", "junit"])("accepts --output %s", (output) => {
    expect(resolveRunOptions({ output }).outputFormat).toBe(output);
  });

  it("rejects an unknown format and lists the formats it takes", () => {
    expect(() => resolveRunOptions({ output: "pdf" })).toThrow(
      new ConfigError('--output must be one of: markdown, json, sarif, junit (got "pdf")'),
    );
  });
});

describe("resolveRunOptions - sandbox", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the sandbox on by default", () => {
    expect(resolveRunOptions({}).sandbox).toBe(true);
  });

  it("turns it off for --no-sandbox", () => {
    expect(resolveRunOptions({ sandbox: false }).sandbox).toBe(false);
  });

  it("turns it off for FOXHOLE_NO_SANDBOX=1", () => {
    vi.stubEnv("FOXHOLE_NO_SANDBOX", "1");
    expect(resolveRunOptions({}).sandbox).toBe(false);
  });
});

describe("resolveRunOptions - sourceMaps", () => {
  it("defaults to auto", () => {
    expect(resolveRunOptions({}).sourceMaps).toBe("auto");
  });

  it("takes the config value, and the flag over it", () => {
    const config = foxholeConfigSchema.parse({ source_maps: "off" });
    expect(resolveRunOptions({}, config).sourceMaps).toBe("off");
    expect(resolveRunOptions({ sourceMaps: "on" }, config).sourceMaps).toBe("on");
  });

  it("rejects an unknown mode", () => {
    expect(() => resolveRunOptions({ sourceMaps: "always" })).toThrow(
      "--source-maps must be one of: auto, on, off",
    );
  });
});
