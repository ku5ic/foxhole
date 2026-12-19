import type { Browser, Page } from "playwright";

import type { CollectedResources } from "./bundle.js";
import type { LighthouseRunnerResult } from "./lighthouse.js";
import type { RunnerLog } from "./log.js";
import type { MapFetchContext } from "./source-map.js";
import type {
  CheckCategory,
  PageAction,
  SourceMapsMode,
  StorageState,
  ThrottlingPreset,
} from "../types/index.js";

interface RunnerOptions {
  urls: string[];
  checks: CheckCategory[];
  log: RunnerLog;
  throttling: ThrottlingPreset;
  concurrency: number;
  // Lighthouse runs per page; the median run is reported.
  perfRuns: number;
  sandbox: boolean;
  // Route Chromium through the network guard, refusing private and link-local addresses.
  blockPrivateNetwork: boolean;
  // Sent to each audited page's origin; Lighthouse has no per-origin option and sends them to
  // every host.
  headers: Record<string, string>;
  storageState: StorageState | undefined;
  // A selector every page must show before checks run.
  waitFor: string | undefined;
  // For navigation, waitFor, and each action.
  waitTimeout: number;
  // Whether to resolve findings to source files, and how loudly to report a failure.
  sourceMaps: SourceMapsMode;
  // Steps run before a page's checks, keyed by the URL audited.
  actions: Map<string, PageAction[]>;
  // Called as each page finishes, with how many are done out of how many.
  onPageAudited?: ((done: number, total: number, url: string) => void) | undefined;
}

interface BrowserSession {
  browser: Browser;
  cdpPort: number;
  close: () => Promise<void>;
}

interface PageContext {
  url: string;
  page: Page;
  // The page's one Lighthouse run, started on the first call and shared by perf and agentic.
  lighthouse: () => Promise<LighthouseRunnerResult>;
  options: RunnerOptions;
  // What the page loaded, recorded during its one navigation; empty unless bundle runs.
  bundleResources: Promise<CollectedResources>;
  // Config actions changed the page after it loaded, a state Lighthouse cannot reach.
  changedByActions: boolean;
  // How this page's checks fetch the source maps its scripts name.
  sourceMaps: MapFetchContext;
}

export type { BrowserSession, PageContext, RunnerOptions };
