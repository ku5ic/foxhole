import type { OutputFormat } from "../types/index.js";

// A numeric flag's value, or NaN for anything that is not wholly a number, for the validators
// to reject. Commander passes the previous value as a second argument, which parseInt would
// take as a radix.
export function parseNumberFlag(value: string): number {
  return value.trim() === "" ? NaN : Number(value);
}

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
