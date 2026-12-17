import type { OutputFormat } from "../types/index.js";

export interface RunOptions {
  url?: string;
  urls?: string;
  build?: string;
  checks?: string;
  output?: OutputFormat;
  out?: string;
  config?: string;
  threshold?: number;
  throttling?: string;
  concurrency?: number;
  perfRuns?: number;
  quiet?: boolean;
  excludeFramework?: boolean;
  sandbox?: boolean;
  baseline?: string;
  header?: string[];
  storageState?: string;
  waitFor?: string;
  waitTimeout?: number;
  sitemap?: string;
  maxUrls?: number;
}
