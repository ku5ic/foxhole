import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createSourceResolver } from "../../src/audit/source-location.js";
import type { RunnerPageResult, SourceCandidate, SourceLocation } from "../../src/types/index.js";
import { makeFinding, makePageResult } from "../helpers/reports.js";

const LOCAL_PAGE = "http://127.0.0.1:4173/";
const APP = ["<script>", "  let count = 0;", "</script>", '<button id="save">Save</button>', ""];

let workDir: string;
let outsideDir: string;

beforeEach(async () => {
  const tmp = await fs.realpath(os.tmpdir());
  workDir = await fs.mkdtemp(path.join(tmp, "foxhole-src-"));
  outsideDir = await fs.mkdtemp(path.join(tmp, "foxhole-out-"));
  vi.spyOn(process, "cwd").mockReturnValue(workDir);
  await fs.mkdir(path.join(workDir, "src"));
  await fs.writeFile(path.join(workDir, "src", "App.svelte"), APP.join("\n"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all([
    fs.rm(workDir, { recursive: true, force: true }),
    fs.rm(outsideDir, { recursive: true, force: true }),
  ]);
});

function candidateFor(file: string, overrides: Partial<SourceCandidate> = {}): SourceCandidate {
  return { file, line: 4, column: 1, element_id: null, ...overrides };
}

// The one finding's verified source, and what the resolver reported along the way.
async function resolve(
  candidate: SourceCandidate | undefined,
  documentOnLoopback = true,
): Promise<{ source: SourceLocation | null; reports: string[] }> {
  const reports: string[] = [];
  const page: RunnerPageResult = {
    ...makePageResult({ url: LOCAL_PAGE }),
    findings: [{ ...makeFinding(), ...(candidate && { source_candidate: candidate }) }],
    document_on_loopback: documentOnLoopback,
  };
  const resolved = await createSourceResolver((message) => {
    reports.push(message);
  })(page);
  const [finding] = resolved.findings;
  expect(finding).not.toHaveProperty("source_candidate");
  expect(resolved).not.toHaveProperty("document_on_loopback");
  return { source: finding?.source ?? null, reports };
}

describe("createSourceResolver", () => {
  it("verifies a relative candidate and reads its line with one line of context", async () => {
    const { source } = await resolve(candidateFor("src/App.svelte", { column: 3 }));

    expect(source).toEqual({
      file: path.join(workDir, "src", "App.svelte"),
      line: 4,
      column: 3,
      snippet: ["</script>", '<button id="save">Save</button>', ""].join("\n"),
    });
  });

  it("accepts an absolute path inside the working directory", async () => {
    const file = path.join(workDir, "src", "App.svelte");

    const { source } = await resolve(candidateFor(file, { line: 1 }));

    expect(source).toMatchObject({ file, line: 1, snippet: "<script>\n  let count = 0;" });
  });

  it("puts a candidate with no column at the start of its line", async () => {
    const { source } = await resolve(candidateFor("src/App.svelte", { column: null }));

    expect(source?.column).toBe(1);
  });

  it("finds a Vue line from the one line that sets the element's id", async () => {
    const { source } = await resolve(
      candidateFor("src/App.svelte", { line: null, column: null, element_id: "save" }),
    );

    expect(source).toMatchObject({ line: 4, column: 9 });
  });

  it("caps each snippet line at 200 characters", async () => {
    await fs.writeFile(path.join(workDir, "src", "Long.svelte"), `<p>${"x".repeat(300)}</p>`);

    const { source } = await resolve(candidateFor("src/Long.svelte", { line: 1 }));

    expect(source?.snippet).toHaveLength(200);
  });

  it("leaves a finding with no candidate without a source, and says nothing", async () => {
    expect(await resolve(undefined)).toEqual({ source: null, reports: [] });
  });

  describe("drops the candidate, and says why", () => {
    it.each([
      ["a .env file", ".env", "API_KEY=1\n", "not a source file"],
      ["a file in node_modules", "node_modules/lib/index.js", "x()\n", "not a source file"],
      ["a file in a dot folder", ".git/hooks/run.js", "x()\n", "not a source file"],
      ["a file of 2 MB", "src/Big.svelte", "x".repeat(2 * 1024 * 1024), "larger than 1 MB"],
      ["a line past the end", "src/Short.svelte", "<p>one</p>", "line 4 is past the end"],
    ])("%s", async (_case, relative, content, reason) => {
      await fs.mkdir(path.dirname(path.join(workDir, relative)), { recursive: true });
      await fs.writeFile(path.join(workDir, relative), content);

      const { source, reports } = await resolve(candidateFor(relative));

      expect(source).toBeNull();
      expect(reports.join("\n")).toContain(reason);
    });

    it("a symlink out of the working directory", async () => {
      await fs.writeFile(path.join(outsideDir, "Secret.svelte"), APP.join("\n"));
      await fs.symlink(
        path.join(outsideDir, "Secret.svelte"),
        path.join(workDir, "src", "Link.svelte"),
      );

      const { source, reports } = await resolve(candidateFor("src/Link.svelte"));

      expect(source).toBeNull();
      expect(reports.join("\n")).toContain("outside the working directory");
    });

    it("a source-named symlink to a .env file inside the working directory", async () => {
      await fs.writeFile(path.join(workDir, ".env"), "API_KEY=1\n");
      await fs.symlink(path.join(workDir, ".env"), path.join(workDir, "src", "Env.svelte"));

      const { source, reports } = await resolve(candidateFor("src/Env.svelte", { line: 1 }));

      expect(source).toBeNull();
      expect(reports.join("\n")).toContain("not a source file");
    });

    it("a file that does not exist", async () => {
      const { source, reports } = await resolve(candidateFor("src/Gone.svelte"));

      expect(source).toBeNull();
      expect(reports.join("\n")).toContain("outside the working directory or missing");
    });

    it("a Vue id that only a data-testid or a bound :id line carries", async () => {
      await fs.writeFile(
        path.join(workDir, "src", "Bound.vue"),
        '<button :id="btnId">Save</button>\n<div data-testid="save">x</div>\n',
      );

      const { source, reports } = await resolve(
        candidateFor("src/Bound.vue", { line: null, column: null, element_id: "save" }),
      );

      expect(source).toBeNull();
      expect(reports.join("\n")).toContain("no single line sets id save");
    });

    it("a Vue id that matches more than one line", async () => {
      await fs.writeFile(
        path.join(workDir, "src", "Twice.vue"),
        '<button id="save">a</button>\n<button id="save">b</button>\n',
      );

      const { source, reports } = await resolve(
        candidateFor("src/Twice.vue", { line: null, column: null, element_id: "save" }),
      );

      expect(source).toBeNull();
      expect(reports.join("\n")).toContain("no single line sets id save");
    });
  });

  it("gives no source when the audited document left loopback, without reading the file", async () => {
    const readFile = vi.spyOn(fs, "readFile");

    const { source, reports } = await resolve(candidateFor("src/App.svelte"), false);

    expect(source).toBeNull();
    expect(reports).toEqual([]);
    expect(readFile).not.toHaveBeenCalled();
  });

  it("reads a file once for every finding that points into it", async () => {
    const readFile = vi.spyOn(fs, "readFile");
    const candidate = candidateFor("src/App.svelte");
    const page: RunnerPageResult = {
      ...makePageResult({ url: LOCAL_PAGE }),
      findings: [
        { ...makeFinding({ id: "a" }), source_candidate: candidate },
        { ...makeFinding({ id: "b" }), source_candidate: { ...candidate, line: 2 } },
      ],
      document_on_loopback: true,
    };

    const resolved = await createSourceResolver(() => undefined)(page);

    expect(resolved.findings.map((finding) => finding.source?.line)).toEqual([4, 2]);
    expect(readFile).toHaveBeenCalledTimes(1);
  });
});
