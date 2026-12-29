export const EXPECTED_SHARDS: string[];

export interface MutationCounts {
  detected: number;
  undetected: number;
  ignored: number;
  killed: number;
  timeout: number;
  survived: number;
  noCoverage: number;
  errors: number;
}

export interface MutationReport {
  schemaVersion?: string;
  thresholds?: unknown;
  files?: Record<string, { mutants?: Array<{ status: string }> }>;
}

export function mutationScore(counts: MutationCounts): number;
export function collectCounts(report: MutationReport): MutationCounts;
export function mergeReports(reports: MutationReport[]): MutationReport;
export function loadShardReports(dir: string, expectedShards?: string[]): MutationReport[];
export function summarize(
  reports: MutationReport[],
  breakThreshold?: number,
): { merged: MutationReport; counts: MutationCounts; score: number; passed: boolean };
export function createReportHtml(report: MutationReport): string;
export function writeMergedReports(report: MutationReport, jsonOut: string, htmlOut: string): void;
