import path from "node:path";

import { describe, expect, it } from "vitest";

import { ConfigError } from "../../src/errors.js";
import { serveStaticBuild } from "../../src/server/static.js";

const fixtureBuild = path.resolve(import.meta.dirname, "..", "fixtures", "static");

describe("serveStaticBuild", () => {
  it.each([
    ["an .html path itself, with no redirect to its clean URL", "/index.html"],
    ["a clean URL from its .html file", "/multiple-h1"],
  ])("serves %s", async (_case, requestPath) => {
    const server = await serveStaticBuild(fixtureBuild);
    try {
      const response = await fetch(new URL(requestPath, server.url), { redirect: "manual" });

      expect(response.status).toBe(200);
    } finally {
      await server.close();
    }
  });

  it.each([
    ["a file", path.join(fixtureBuild, "index.html"), "Build path is not a directory"],
    ["a missing path", path.join(fixtureBuild, "missing-dir"), "Build directory not found"],
  ])("refuses %s as a build directory", async (_case, buildPath, message) => {
    const serving = serveStaticBuild(buildPath);
    await expect(serving).rejects.toThrow(ConfigError);
    await expect(serving).rejects.toThrow(message);
  });
});
