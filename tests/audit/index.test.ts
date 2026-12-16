import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildAuditReport } from "../../src/audit/index.js";
import { runAudit } from "../../src/runner/index.js";
import { serveStaticBuild } from "../../src/server/static.js";

vi.mock("../../src/runner/index.js", () => ({
  runAudit: vi.fn(),
}));

vi.mock("../../src/server/static.js", () => ({
  serveStaticBuild: vi.fn(),
}));

const BASE_OPTIONS = {
  checks: ["a11y" as const],
  quiet: true,
  throttling: "none" as const,
  inputMode: "build" as const,
  concurrency: 1,
  perfRuns: 1,
  sourceMaps: "auto" as const,
  sandbox: true,
};

const close = vi.fn(() => Promise.resolve());

beforeEach(() => {
  vi.mocked(serveStaticBuild).mockResolvedValue({ url: "http://localhost:1234", close });
  vi.mocked(runAudit).mockResolvedValue([]);
});

describe("buildAuditReport with a build directory", () => {
  it("serves the build, resolves root-relative urls against it, and closes it", async () => {
    await buildAuditReport({
      ...BASE_OPTIONS,
      build: "./tests/fixtures/static",
      urls: ["/index.html", "/about.html", "https://external.example.com"],
    });

    expect(serveStaticBuild).toHaveBeenCalledWith("./tests/fixtures/static");
    expect(runAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        urls: [
          "http://localhost:1234/index.html",
          "http://localhost:1234/about.html",
          "https://external.example.com/",
        ],
      }),
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes the server even when the audit throws", async () => {
    vi.mocked(runAudit).mockRejectedValue(new Error("audit blew up"));

    await expect(
      buildAuditReport({ ...BASE_OPTIONS, build: "./dist", urls: ["/index.html"] }),
    ).rejects.toThrow("audit blew up");
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not start a server without a build directory", async () => {
    await buildAuditReport({ ...BASE_OPTIONS, inputMode: "urls", urls: ["https://example.com"] });

    expect(serveStaticBuild).not.toHaveBeenCalled();
  });
});
