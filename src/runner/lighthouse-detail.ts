import { z } from "zod";

import { formatKb, sanitizeResourceUrl } from "./resource-label.js";
import { sanitizeSelector } from "./sanitize.js";

// How many resources, elements or failed checks one finding lists.
const MAX_PARTS = 5;
// Lighthouse's checklist labels have it; reports are plain ASCII.
const CURLY_APOSTROPHE = "\u{2019}";

// A field in another shape reads as missing, so one odd column never hides the rest of a row.
const rowSchema = z.object({
  url: z.string().optional().catch(undefined),
  node: z.object({ selector: z.string() }).optional().catch(undefined),
  wastedBytes: z.number().optional().catch(undefined),
  wastedMs: z.number().optional().catch(undefined),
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

function describeRow(row: Row): string[] {
  const name = [
    row.node === undefined ? "" : sanitizeSelector(row.node.selector),
    row.url === undefined ? "" : sanitizeResourceUrl(row.url),
  ]
    .filter((part) => part !== "")
    .join(" ");
  return name === "" ? [] : [`${name}${describeSaving(row)}`];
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
        .map((check) => check.label.replaceAll(CURLY_APOSTROPHE, "'"));
    }
  }
}

// The resources, elements and failed checks an audit's details name, or null when they name none.
// All but the checklist labels is page-controlled text.
function describeAuditDetails(details: unknown): string | null {
  const parts = describeParts(details);
  return parts.length === 0 ? null : listFirst(parts, "; ");
}

export { describeAuditDetails };
