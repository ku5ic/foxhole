import { ConfigError } from "../errors.js";
import type { FoxholeConfig } from "./schema.js";
import type { InputMode } from "../types/index.js";

interface TargetInput {
  url?: string | undefined;
  urls?: string[] | undefined;
}

// How the caller spells each input in errors: --url for the CLI, url for MCP.
interface TargetNames {
  url: string;
  urls: string;
  build: string;
}

// Targets from a flag or tool input replace the config's as a whole; url and urls conflict
// within one source.
function chooseSource(
  input: TargetInput,
  config: FoxholeConfig | undefined,
  names: TargetNames,
): TargetInput {
  if (input.url !== undefined && input.urls !== undefined) {
    throw new ConfigError(`${names.url} and ${names.urls} are mutually exclusive`);
  }
  if (input.url !== undefined || input.urls !== undefined) return input;
  if (config?.url !== undefined && config.urls !== undefined) {
    throw new ConfigError("the config sets both url and urls");
  }
  return { url: config?.url, urls: config?.urls };
}

// A build is served at urls paths, so it needs urls and takes no url.
function buildTargets(source: TargetInput, names: TargetNames): string[] {
  if (source.url !== undefined) {
    throw new ConfigError(`${names.url} and ${names.build} are mutually exclusive`);
  }
  if (source.urls === undefined || source.urls.length === 0) {
    throw new ConfigError(`${names.build} requires ${names.urls}`);
  }
  return source.urls;
}

// How an entry point names its inputs in errors, and its error when no target is given.
interface TargetMessages {
  names: TargetNames;
  missing: string;
}

// One rule for the CLI and MCP, which name the inputs differently in errors.
function resolveTargets(
  input: TargetInput,
  config: FoxholeConfig | undefined,
  build: boolean,
  messages: TargetMessages,
): { urls: string[]; inputMode: InputMode } {
  const source = chooseSource(input, config, messages.names);
  if (build) return { urls: buildTargets(source, messages.names), inputMode: "build" };
  if (source.url !== undefined) return { urls: [source.url], inputMode: "url" };
  if (source.urls !== undefined && source.urls.length > 0) {
    return { urls: source.urls, inputMode: "urls" };
  }
  throw new ConfigError(messages.missing);
}

export { resolveTargets };
