import type { OutputFormat } from "../types/index.js";

export interface RunOptions {
  url?: string;
  urls?: string;
  build?: string;
  checks?: string;
  output?: OutputFormat;
  out?: string;
  config?: string;
  threshold?: string;
  throttling?: string;
  concurrency?: string;
  perfRuns?: string;
  quiet?: boolean;
  excludeFramework?: boolean;
  sandbox?: boolean;
  baseline?: string;
  header?: string[];
  storageState?: string;
  waitFor?: string;
  waitTimeout?: string;
  sitemap?: string;
  maxUrls?: string;
}
