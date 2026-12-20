// Folder direction and cycles, from docs/spec/architecture.md sections 1 and 5.
// ESLint keeps the engine-package rules, which need allowTypeImports.

const LEAF_MODULES = "^src/(types|catalog)/|^src/errors[.]ts$";
// The most dependents a non-leaf module had when the rule was added (src/runner/finding-id.ts).
const MAX_DEPENDENTS = 9;

/**
@type {import("dependency-cruiser").IConfiguration}
*/
export default {
  forbidden: [
    {
      name: "no-circular",
      comment: "No import cycle, type-only imports included.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "runner-stays-below",
      comment: "The runner imports only runner, catalog, errors and types.",
      severity: "error",
      from: { path: "^src/runner/" },
      to: { path: "^src/", pathNot: "^src/(runner|catalog|types)/|^src/errors[.]ts$" },
    },
    {
      name: "config-stays-below",
      comment: "Config never imports the layers that consume it.",
      severity: "error",
      from: { path: "^src/config/" },
      to: { path: "^src/(audit|runner|report|cli|mcp|server)/" },
    },
    {
      name: "report-renders-types",
      comment: "Renderers import only types and other renderers.",
      severity: "error",
      from: { path: "^src/report/" },
      to: { path: "^src/", pathNot: "^src/(report|types)/" },
    },
    {
      name: "types-is-a-leaf",
      severity: "error",
      from: { path: "^src/types/" },
      to: { path: "^src/", pathNot: "^src/types/" },
    },
    {
      name: "catalog-is-a-leaf",
      comment: "The catalog holds rule data and imports only types.",
      severity: "error",
      from: { path: "^src/catalog/" },
      to: { path: "^src/", pathNot: "^src/(catalog|types)/" },
    },
    {
      name: "audit-stays-below-entry-points",
      severity: "error",
      from: { path: "^src/audit/" },
      to: { path: "^src/(cli|mcp|report)/" },
    },
    {
      name: "entry-points-delegate-to-audit",
      comment: "MCP tools and CLI commands delegate to src/audit/, never to src/runner/.",
      severity: "error",
      from: { path: "^src/(cli|mcp)/" },
      to: { path: "^src/runner/" },
    },
    {
      name: "mcp-is-not-cli",
      severity: "error",
      from: { path: "^src/mcp/" },
      to: { path: "^src/cli/" },
    },
    {
      name: "stable-dependencies",
      comment: "Depend in the direction of stability.",
      severity: "error",
      // cli and mcp are the outermost layer; only their own tool files depend on them.
      from: { path: "^src/([^/]+)/", pathNot: "^src/(cli|mcp)/" },
      to: {
        path: "^src/",
        pathNot: [
          // Inside a folder, an index or queue composes its own parts.
          "^src/$1/",
          // Path and JSON-file guards whose instability is their node and errors imports.
          "^src/parse-json[.]ts$",
          "^src/config/cwd-path[.]ts$",
          // The runner facade: audit/index.ts calling it is the data flow CLAUDE.md names.
          "^src/runner/index[.]ts$",
        ],
        moreUnstable: true,
      },
    },
    {
      name: "dependents-cap",
      comment:
        "A non-leaf module with more dependents than this is a hub that every change reopens.",
      severity: "error",
      from: { path: "^src/" },
      module: { path: "^src/", pathNot: LEAF_MODULES, numberOfDependentsMoreThan: MAX_DEPENDENTS },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "default"],
    },
  },
};
