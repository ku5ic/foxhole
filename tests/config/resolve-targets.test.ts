import { describe, expect, it } from "vitest";

import { resolveTargets } from "../../src/config/resolve-targets.js";
import { foxholeConfigSchema } from "../../src/config/schema.js";
import { ConfigError } from "../../src/errors.js";

const NAMES = { url: "url", urls: "urls", build: "build" };
const MISSING = "No URL provided.";
const config = (fields: object): ReturnType<typeof foxholeConfigSchema.parse> =>
  foxholeConfigSchema.parse(fields);

describe("resolveTargets", () => {
  it("lets the flag or input win over the config as a whole", () => {
    const fromConfig = config({ urls: ["https://config.example/"] });

    expect(
      resolveTargets({ url: "https://flag.example/" }, fromConfig, false, NAMES, MISSING),
    ).toEqual({
      urls: ["https://flag.example/"],
      inputMode: "url",
    });
  });

  it("falls back to the config's urls", () => {
    expect(resolveTargets({}, config({ urls: ["/a", "/b"] }), false, NAMES, MISSING)).toEqual({
      urls: ["/a", "/b"],
      inputMode: "urls",
    });
  });

  it("serves a build's urls in build mode", () => {
    expect(resolveTargets({ urls: ["/index.html"] }, undefined, true, NAMES, MISSING)).toEqual({
      urls: ["/index.html"],
      inputMode: "build",
    });
  });

  it.each([
    [
      "url and urls in one input",
      { url: "https://a.example/", urls: ["https://b.example/"] },
      undefined,
      false,
      "url and urls are mutually exclusive",
    ],
    [
      "url and urls in the config",
      {},
      config({ url: "https://a.example/", urls: ["/b"] }),
      false,
      "the config sets both url and urls",
    ],
    [
      "a build with url",
      { url: "https://a.example/" },
      undefined,
      true,
      "url and build are mutually exclusive",
    ],
    ["a build without urls", {}, undefined, true, "build requires urls"],
    ["no target at all", {}, undefined, false, MISSING],
  ])("refuses %s", (_case, input, fromConfig, build, message) => {
    expect(() => resolveTargets(input, fromConfig, build, NAMES, MISSING)).toThrow(
      new ConfigError(message),
    );
  });
});
