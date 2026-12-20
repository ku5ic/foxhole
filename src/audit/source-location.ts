import fs from "node:fs/promises";
import path from "node:path";

import { resolvePathInsideCwd } from "../config/cwd-path.js";
import type {
  Finding,
  PageResult,
  RunnerFinding,
  RunnerPageResult,
  SourceCandidate,
  SourceLocation,
} from "../types/index.js";

const SOURCE_EXTENSIONS = new Set([".svelte", ".vue", ".jsx", ".tsx", ".ts", ".js", ".mjs"]);
const MAX_SOURCE_FILE_BYTES = 1024 * 1024;
const MAX_SNIPPET_LINE_LENGTH = 200;
const MAX_SHOWN_PATH_LENGTH = 200;

class CandidateRefused extends Error {}

// A verified file's lines, read once per run however many findings point into it.
type FileLines = Map<string, Promise<string[]>>;

// The source extensions only, and nothing under a dot folder (.env, .git) or node_modules.
function isSourcePath(relative: string): boolean {
  const hidden = relative
    .split(path.sep)
    .some((segment) => segment === "node_modules" || (segment.startsWith(".") && segment !== ".."));
  return SOURCE_EXTENSIONS.has(path.extname(relative)) && !hidden;
}

async function readLines(file: string): Promise<string[]> {
  try {
    const { size } = await fs.stat(file);
    if (size > MAX_SOURCE_FILE_BYTES) throw new CandidateRefused("larger than 1 MB");
    const text = await fs.readFile(file, "utf8");
    return text.split(/\r?\n/);
  } catch (error) {
    throw error instanceof CandidateRefused ? error : new CandidateRefused("could not be read");
  }
}

interface Position {
  line: number;
  column: number;
}

// A Vue candidate has a file and the element's id: the line is the one line that sets that id.
// The id attribute starts after whitespace or the tag name's `<`, so data-testid and a bound :id
// never count.
function lineForId(lines: string[], elementId: string | null): Position {
  if (elementId === null) throw new CandidateRefused("no line and no element id");
  const escaped = elementId.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const attribute = new RegExp(String.raw`(?:^|[\s<])id=(["'])${escaped}\1`);
  const matches: Position[] = [];
  for (const [index, text] of lines.entries()) {
    const found = attribute.exec(text);
    if (found !== null) {
      matches.push({ line: index + 1, column: found.index + found[0].indexOf("id=") + 1 });
    }
  }
  const [match] = matches;
  if (match === undefined || matches.length > 1) {
    throw new CandidateRefused(`no single line sets id ${elementId}`);
  }
  return match;
}

function snippetAround(lines: string[], line: number): string {
  return lines
    .slice(Math.max(0, line - 2), line + 1)
    .map((text) => text.slice(0, MAX_SNIPPET_LINE_LENGTH))
    .join("\n");
}

// The candidate's file as an absolute path inside the working directory, checked before any read.
// The file a link points to passes the same check as the name, since src/App.svelte may link to
// .env.
async function resolveCandidateFile(requested: string): Promise<string> {
  const cwd = process.cwd();
  if (!isSourcePath(path.relative(cwd, path.resolve(cwd, requested)))) {
    throw new CandidateRefused("not a source file");
  }
  let file: string;
  let target: string;
  try {
    file = await resolvePathInsideCwd(requested, "source");
    target = path.relative(await fs.realpath(cwd), await fs.realpath(file));
  } catch {
    throw new CandidateRefused("outside the working directory or missing");
  }
  if (!isSourcePath(target)) throw new CandidateRefused("not a source file");
  return file;
}

async function verifyCandidate(
  candidate: SourceCandidate,
  fileLines: FileLines,
): Promise<SourceLocation> {
  const file = await resolveCandidateFile(candidate.file);
  let pending = fileLines.get(file);
  if (pending === undefined) {
    pending = readLines(file);
    fileLines.set(file, pending);
  }
  const lines = await pending;
  const position: Position =
    candidate.line === null
      ? lineForId(lines, candidate.element_id)
      : { line: candidate.line, column: candidate.column ?? 1 };
  if (position.line > lines.length) {
    throw new CandidateRefused(`line ${String(position.line)} is past the end`);
  }
  return { file, ...position, snippet: snippetAround(lines, position.line) };
}

// Turns each runner candidate into a verified `source`, or drops it with the reason passed to
// report. Only a document served from loopback (a --build run or a local dev server) can point at
// files in the working directory, so candidates from any other document, including one a
// loopback URL redirected to, are dropped without a read.
function createSourceResolver(
  report: (message: string) => void,
): (page: RunnerPageResult) => Promise<PageResult> {
  const fileLines: FileLines = new Map();

  const resolveFinding = async (
    { source_candidate: candidate, ...finding }: RunnerFinding,
    local: boolean,
  ): Promise<Finding> => {
    if (candidate === undefined || !local) return finding;
    try {
      return { ...finding, source: await verifyCandidate(candidate, fileLines) };
    } catch (error) {
      if (!(error instanceof CandidateRefused)) throw error;
      report(`source ${candidate.file.slice(0, MAX_SHOWN_PATH_LENGTH)} not used: ${error.message}`);
      return finding;
    }
  };

  return async ({ document_on_loopback: local = false, ...page }) => {
    const findings = await Promise.all(
      page.findings.map((finding) => resolveFinding(finding, local)),
    );
    return { ...page, findings };
  };
}

export { createSourceResolver };
