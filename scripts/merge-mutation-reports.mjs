#!/usr/bin/env node
/**
 * Merge per-shard Stryker JSON reports and enforce the repository mutation
 * score gate. Shard jobs disable Stryker's own break threshold because a
 * single directory can sit below 70% even when the combined score does not.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const DETECTED = new Set(["Killed", "Timeout"]);
const UNDETECTED = new Set(["Survived", "NoCoverage"]);
const IGNORED = new Set(["Ignored", "CompileError", "RuntimeError"]);

export function mutationScore(counts) {
  const valid = counts.detected + counts.undetected;
  if (valid === 0) return 0;
  return (counts.detected / valid) * 100;
}

export function collectCounts(report) {
  const counts = {
    detected: 0,
    undetected: 0,
    ignored: 0,
    killed: 0,
    timeout: 0,
    survived: 0,
    noCoverage: 0,
    errors: 0,
  };
  for (const file of Object.values(report.files ?? {})) {
    for (const mutant of file.mutants ?? []) {
      const status = mutant.status;
      if (status === "Killed") counts.killed += 1;
      else if (status === "Timeout") counts.timeout += 1;
      else if (status === "Survived") counts.survived += 1;
      else if (status === "NoCoverage") counts.noCoverage += 1;
      else if (status === "CompileError" || status === "RuntimeError") counts.errors += 1;

      if (DETECTED.has(status)) counts.detected += 1;
      else if (UNDETECTED.has(status)) counts.undetected += 1;
      else if (IGNORED.has(status)) counts.ignored += 1;
      else throw new Error(`Unknown mutant status: ${status}`);
    }
  }
  return counts;
}

export function mergeReports(reports) {
  if (reports.length === 0) throw new Error("No mutation reports to merge");
  const files = {};
  for (const report of reports) {
    for (const [file, result] of Object.entries(report.files ?? {})) {
      if (files[file]) throw new Error(`Duplicate mutated file in shard reports: ${file}`);
      files[file] = result;
    }
  }
  return {
    schemaVersion: reports[0].schemaVersion ?? "1.0",
    thresholds: reports[0].thresholds,
    files,
  };
}

function jsonFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...jsonFiles(full));
    else if (entry.name.endsWith(".json")) found.push(full);
  }
  return found.sort();
}

export function loadReports(dir) {
  const files = jsonFiles(dir);
  if (files.length === 0) throw new Error(`No JSON mutation reports found in ${dir}`);
  return files.map((file) => JSON.parse(readFileSync(file, "utf8")));
}

function parseArgs(argv) {
  const opts = { dir: "reports/mutation", breakThreshold: 70 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--break") {
      opts.breakThreshold = Number(argv[++i]);
    } else if (!arg.startsWith("-")) {
      opts.dir = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

export function summarize(reports, breakThreshold = 70) {
  const merged = mergeReports(reports);
  const counts = collectCounts(merged);
  const score = mutationScore(counts);
  return { merged, counts, score, passed: score >= breakThreshold };
}

const isDirectRun = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const opts = parseArgs(process.argv.slice(2));
  const { counts, score, passed } = summarize(loadReports(opts.dir), opts.breakThreshold);
  const line =
    `Merged mutation score ${score.toFixed(2)} ` +
    `(killed ${counts.killed}, timeout ${counts.timeout}, survived ${counts.survived}, ` +
    `no coverage ${counts.noCoverage}, ignored ${counts.ignored}, errors ${counts.errors})`;
  if (!passed) {
    console.error(`${line} is below break threshold ${opts.breakThreshold}`);
    process.exit(1);
  }
  console.log(`${line} is greater than or equal to break threshold ${opts.breakThreshold}`);
}
