import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { resolveAuth } from "../../src/config/auth.js";
import type { DiscoveredConfig } from "../../src/config/discover.js";
import { ConfigError } from "../../src/errors.js";

const SECRET = "Bearer s3cret-token";

const storageState = {
  cookies: [
    {
      name: "session",
      value: "abc",
      domain: "127.0.0.1",
      path: "/",
      expires: -1,
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
    },
  ],
  origins: [],
};

let directory: string;

beforeAll(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "foxhole-auth-"));
  await fs.writeFile(path.join(directory, "state.json"), JSON.stringify(storageState));
  await fs.writeFile(path.join(directory, "broken.json"), `{"cookies": [{"value": "${SECRET}"}]}`);
});

afterAll(async () => {
  await fs.rm(directory, { recursive: true });
});

function configAt(config: DiscoveredConfig["config"]): DiscoveredConfig {
  return { config, path: path.join(directory, "foxhole.config.json") };
}

const baseConfig = { checks: ["a11y" as const], output: "json" as const, exclude_framework: false };

describe("resolveAuth headers", () => {
  it("parses repeated --header flags, trimming around the first colon", async () => {
    const auth = await resolveAuth(
      { header: [`Authorization: ${SECRET}`, "x-team:web:a"] },
      undefined,
    );

    expect(auth.headers).toEqual({ Authorization: SECRET, "x-team": "web:a" });
  });

  it("uses the config's headers when no --header is given", async () => {
    const auth = await resolveAuth({}, configAt({ ...baseConfig, headers: { "x-auth": "1" } }));

    expect(auth.headers).toEqual({ "x-auth": "1" });
  });

  it("replaces the config's headers with the --header flags", async () => {
    const auth = await resolveAuth(
      { header: ["x-flag: 2"] },
      configAt({ ...baseConfig, headers: { "x-auth": "1" } }),
    );

    expect(auth.headers).toEqual({ "x-flag": "2" });
  });

  it.each([
    ["a flag with no colon", [SECRET]],
    ["a name that is not an HTTP token", [`Auth ${SECRET}: x`]],
    ["a value with a line break", [`Authorization: ${SECRET}\r\nX-Evil: 1`]],
    ["a Cookie header", [`Cookie: ${SECRET}`]],
  ])("rejects %s without echoing the value", async (_case, header) => {
    const result = resolveAuth({ header }, undefined);

    await expect(result).rejects.toThrow(ConfigError);
    await expect(result).rejects.not.toThrow(SECRET);
  });
});

describe("resolveAuth storage state", () => {
  it("reads and validates the --storage-state file", async () => {
    const auth = await resolveAuth({ storageState: path.join(directory, "state.json") }, undefined);

    expect(auth.storageState).toEqual(storageState);
  });

  it("resolves the config's storage_state against the config file's folder", async () => {
    const auth = await resolveAuth({}, configAt({ ...baseConfig, storage_state: "state.json" }));

    expect(auth.storageState?.cookies[0]?.name).toBe("session");
  });

  it("has no headers and no storage state when neither is set", async () => {
    const auth = await resolveAuth({}, undefined);

    expect(auth).toEqual({ headers: {}, storageState: undefined });
  });

  it("rejects an invalid file without quoting its content", async () => {
    const result = resolveAuth({ storageState: path.join(directory, "broken.json") }, undefined);

    await expect(result).rejects.toThrow(ConfigError);
    await expect(result).rejects.not.toThrow(SECRET);
  });
});
