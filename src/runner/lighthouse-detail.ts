import { z } from "zod";

import { formatKb, sanitizeResourceUrl } from "./resource-label.js";
import { sanitizeSelector } from "./sanitize.js";

// How many resources, elements or failed checks one finding lists.
const MAX_PARTS = 5;
// The longest problem text shown. A manifest the audited site serves can be quoted in one.
const MAX_TEXT_LENGTH = 200;
// Lighthouse writes its own text with it; reports are plain ASCII.
const CURLY_APOSTROPHE = "\u{2019}";

function plainText(text: string): string {
  return text.replaceAll(CURLY_APOSTROPHE, "'").slice(0, MAX_TEXT_LENGTH);
}

// A manifest's URL can be on another site, so it keeps its host and loses its query.
function withoutQuery(text: string): string {
  if (!/^https?:/i.test(text) || !URL.canParse(text)) return text;
  const { origin, pathname } = new URL(text);
  return `${origin}${pathname}`;
}

const textSchema = z.string().transform((text) => plainText(text));
const selectorSchema = z
  .object({ selector: z.string() })
  .transform(({ selector }) => sanitizeSelector(selector));

// A field in another shape reads as missing, so one odd column never hides the rest of a row.
// What a row is about is in node, element or url, and what is wrong with it in message, issue or
// description.
const rowSchema = z.object({
  node: selectorSchema.optional().catch(undefined),
  element: z
    .union([selectorSchema, z.string().transform((text) => plainText(withoutQuery(text)))])
    .optional()
    .catch(undefined),
  url: z
    .string()
    .transform((url) => sanitizeResourceUrl(url))
    .optional()
    .catch(undefined),
  wastedBytes: z.number().optional().catch(undefined),
  wastedMs: z.number().optional().catch(undefined),
  message: textSchema.optional().catch(undefined),
  issue: textSchema.optional().catch(undefined),
  description: textSchema.optional().catch(undefined),
});
type Row = z.infer<typeof rowSchema>;

const rowsSchema = z.array(rowSchema);
const anyListSchema = z.array(z.unknown());
const checksSchema = z.record(z.string(), z.object({ label: z.string(), value: z.boolean() }));

// The Lighthouse details types that name what an audit means (lighthouse/types/lhr/audit-details).
const detailsSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("opportunity"), items: rowsSchema }),
  z.object({ type: z.literal("table"), items: rowsSchema }),
  z.object({ type: z.literal("list"), items: anyListSchema }),
  z.object({ type: z.literal("list-section"), value: z.unknown() }),
  z.object({ type: z.literal("node"), selector: z.string() }),
  z.object({ type: z.literal("network-tree"), chains: z.unknown() }),
  z.object({ type: z.literal("checklist"), items: checksSchema }),
]);

const chainsSchema = z.record(
  z.string(),
  z.object({ url: z.string(), isLongest: z.boolean().optional(), children: z.unknown() }),
);

function describeSaving({ wastedBytes = 0, wastedMs = 0 }: Row): string {
  if (wastedBytes > 0) return ` (${formatKb(wastedBytes)} could be saved)`;
  return wastedMs > 0 ? ` (${String(Math.round(wastedMs))} ms could be saved)` : "";
}

function joinPresent(parts: (string | undefined)[], separator: string): string {
  return parts.filter((part) => part !== undefined && part !== "").join(separator);
}

function describeRow(row: Row): string[] {
  const name = joinPresent([row.node, row.element, row.url], " ");
  const subject = name === "" ? "" : `${name}${describeSaving(row)}`;
  const text = joinPresent([subject, row.message ?? row.issue ?? row.description], ": ");
  return text === "" ? [] : [text];
}

function listFirst(parts: string[], separator: string): string {
  const more = parts.length - MAX_PARTS;
  const shown = parts.slice(0, MAX_PARTS);
  return (more > 0 ? [...shown, `and ${String(more)} more`] : shown).join(separator);
}

// The longest chain's requests from the document down, as one part, or no part without a chain.
function describeChain(chains: unknown): string[] {
  const urls: string[] = [];
  let level = chainsSchema.safeParse(chains);
  while (level.success) {
    const next = Object.values(level.data).find((request) => request.isLongest === true);
    if (next === undefined) break;
    urls.push(sanitizeResourceUrl(next.url));
    level = chainsSchema.safeParse(next.children);
  }
  return urls.length === 0 ? [] : [listFirst(urls, " then ")];
}

function describeParts(details: unknown): string[] {
  const parsed = detailsSchema.safeParse(details);
  if (!parsed.success) return [];
  const part = parsed.data;
  switch (part.type) {
    case "opportunity":
    case "table": {
      return part.items.flatMap((row) => describeRow(row));
    }
    case "list":
    case "list-section": {
      const nested = part.type === "list" ? part.items : [part.value];
      return nested.flatMap((item) => describeParts(item));
    }
    case "node": {
      return [sanitizeSelector(part.selector)];
    }
    case "network-tree": {
      return describeChain(part.chains);
    }
    case "checklist": {
      return Object.values(part.items)
        .filter((check) => !check.value)
        .map((check) => plainText(check.label));
    }
  }
}

// What an audit's details name as wrong, else Lighthouse's explanation, else null. The audited
// page and site control part of this text.
function describeAuditDetails(details: unknown, explanation?: string): string | null {
  const parts = describeParts(details);
  if (parts.length > 0) return listFirst(parts, "; ");
  return explanation === undefined ? null : plainText(explanation);
}

export { describeAuditDetails };
