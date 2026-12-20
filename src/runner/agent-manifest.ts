import { z } from "zod";

const MANIFEST_AUDIT = "ard-schema";

// Which location Lighthouse loaded the agent manifest from, its body, and the linked locations
// that failed before it (lighthouse/types/artifacts.d.ts).
const manifestSchema = z.object({
  discoverySource: z.string(),
  content: z.string().nullable(),
  failedSources: z.array(z.unknown()),
});
const manifestArtifactsSchema = z.object({ AgentResourceDiscovery: manifestSchema });

// Paths Lighthouse tries on every site, linked or not.
const PROBED_SOURCES = new Set(["wellKnown", "legacyWellKnown"]);

// An app that answers every path with its HTML page has no manifest, and neither links nor
// misplaces one, so a probe that finds the page says nothing about the site.
function isProbedAppPage(artifacts: unknown): boolean {
  const parsed = manifestArtifactsSchema.safeParse(artifacts);
  if (!parsed.success) return false;
  const { discoverySource, content, failedSources } = parsed.data.AgentResourceDiscovery;
  return (
    PROBED_SOURCES.has(discoverySource) &&
    failedSources.length === 0 &&
    content?.trimStart().startsWith("<") === true
  );
}

// Lighthouse's audits, less the manifest one when the site has no manifest to audit.
function dropAbsentManifest<T>(audits: Record<string, T>, artifacts: unknown): Record<string, T> {
  return isProbedAppPage(artifacts)
    ? Object.fromEntries(Object.entries(audits).filter(([id]) => id !== MANIFEST_AUDIT))
    : audits;
}

export { dropAbsentManifest };
