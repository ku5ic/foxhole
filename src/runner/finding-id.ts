import { createHash } from "node:crypto";

import type { PageResult } from "../types/index.js";

interface FindingIdInput {
  pageUrl: string;
  ruleId: string;
  semanticPath: string;
  textFingerprint: string;
}

function hashId(raw: string): string {
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

// A page's path and query. The origin is left out, so a --build run on a new port, or the same
// site on another host, keeps its finding IDs.
function pageKey(pageUrl: string): string {
  if (!URL.canParse(pageUrl)) return pageUrl;
  const { pathname, search } = new URL(pageUrl);
  return `${pathname}${search}`;
}

// 64-bit hashes (16 hex chars), stable across runs for the same finding on the same path.
// semantic_path comes from the element's markup, so a markup change can change the ID.
// disambiguateFindingIds makes them unique within a report.
function computeFindingId(input: FindingIdInput): string {
  return hashId(
    `${pageKey(input.pageUrl)}\0${input.ruleId}\0${input.semanticPath}\0${input.textFingerprint}`,
  );
}

// Identical findings, on one page or on the same path of two origins, share an ID. Each repeat
// in report order gets that ID hashed with its occurrence index, so the first keeps its ID.
function disambiguateFindingIds(pages: PageResult[]): PageResult[] {
  const seen = new Map<string, number>();
  return pages.map((page) => ({
    ...page,
    findings: page.findings.map((finding) => {
      const occurrence = seen.get(finding.id) ?? 0;
      seen.set(finding.id, occurrence + 1);
      return occurrence === 0
        ? finding
        : { ...finding, id: hashId(`${finding.id}\0${String(occurrence)}`) };
    }),
  }));
}

function buildSemanticPath(html: string): string {
  const trimmed = html.trim();

  const tagMatch = /^<([a-z][a-z0-9-]*)/i.exec(trimmed);
  const tagRaw = tagMatch?.[1];
  if (!tagRaw) return trimmed.slice(0, 64);
  const tag = tagRaw.toLowerCase();

  const idValue = /\sid="([^"]+)"/.exec(trimmed)?.[1];
  if (idValue !== undefined) return `${tag}#${idValue}`;

  const ariaLabel = /\saria-label="([^"]+)"/.exec(trimmed)?.[1];
  if (ariaLabel !== undefined) return `${tag}:${ariaLabel}`;

  const role = /\srole="([^"]+)"/.exec(trimmed)?.[1];
  return role === undefined ? tag : `${tag}[role=${role}]`;
}

function buildTextFingerprint(input: { ruleId: string; detail: string }): string {
  return `${input.ruleId}: ${input.detail}`;
}

export {
  computeFindingId,
  buildSemanticPath,
  buildTextFingerprint,
  disambiguateFindingIds,
  pageKey,
};
