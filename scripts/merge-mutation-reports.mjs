#!/usr/bin/env node
/**
 * Merge per-shard Stryker JSON reports and enforce the repository mutation
 * score gate. Shard jobs disable Stryker's own break threshold because a
 * single directory can sit below 70% even when the combined score does not.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const EXPECTED_SHARDS = ["core-engine", "core", "drivers", "checks", "rest"];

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
    thresholds: reports[0].thresholds ?? { high: 80, low: 70 },
    files,
  };
}

function findShardFile(dir, shard) {
  const direct = path.join(dir, `${shard}.json`);
  if (existsSync(direct)) return direct;
  if (!existsSync(dir)) return undefined;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const nested = path.join(dir, entry.name, `${shard}.json`);
    if (existsSync(nested)) return nested;
  }
  return undefined;
}

export function loadShardReports(dir, expectedShards = EXPECTED_SHARDS) {
  const missing = [];
  const reports = [];
  for (const shard of expectedShards) {
    const file = findShardFile(dir, shard);
    if (!file) missing.push(`${shard}.json`);
    else reports.push(JSON.parse(readFileSync(file, "utf8")));
  }
  if (missing.length > 0) {
    throw new Error(`Missing shard reports: ${missing.join(", ")}`);
  }
  return reports;
}

function parseArgs(argv) {
  const opts = {
    dir: "reports/mutation",
    breakThreshold: 70,
    jsonOut: undefined,
    htmlOut: undefined,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--break") {
      opts.breakThreshold = Number(argv[++i]);
    } else if (arg === "--json-out") {
      opts.jsonOut = argv[++i];
    } else if (arg === "--html-out") {
      opts.htmlOut = argv[++i];
    } else if (!arg.startsWith("-")) {
      opts.dir = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  opts.jsonOut ??= path.join(opts.dir, "mutation.json");
  opts.htmlOut ??= path.join(opts.dir, "mutation.html");
  return opts;
}

export function summarize(reports, breakThreshold = 70) {
  const merged = mergeReports(reports);
  const counts = collectCounts(merged);
  const score = mutationScore(counts);
  return { merged, counts, score, passed: score >= breakThreshold };
}

function escapeHtmlTags(json) {
  return json.replace(/</g, '<"+"');
}

export function createReportHtml(report) {
  const require = createRequire(import.meta.url);
  const scriptPath = require.resolve("mutation-testing-elements/dist/mutation-test-elements.js");
  const scriptContent = readFileSync(scriptPath, "utf8");
  return `<!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <script>
      ${scriptContent}
    </script>
  </head>
  <body>
    <mutation-test-report-app titlePostfix="Stryker">
      Your browser doesn't support <a href="https://caniuse.com/#search=custom%20elements">custom elements</a>.
      Please use a latest version of an evergreen browser (Firefox, Chrome, Safari, Opera, Edge, etc).
    </mutation-test-report-app>
    <script>
      const app = document.querySelector('mutation-test-report-app');
      app.report = ${escapeHtmlTags(JSON.stringify(report))};
      function updateTheme() {
        document.body.style.backgroundColor = app.themeBackgroundColor;
      }
      app.addEventListener('theme-changed', updateTheme);
      updateTheme();
    </script>
  </body>
  </html>`;
}

export function writeMergedReports(report, jsonOut, htmlOut) {
  mkdirSync(path.dirname(jsonOut), { recursive: true });
  mkdirSync(path.dirname(htmlOut), { recursive: true });
  writeFileSync(jsonOut, `${JSON.stringify(report)}\n`);
  writeFileSync(htmlOut, createReportHtml(report));
}

const isDirectRun = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  const opts = parseArgs(process.argv.slice(2));
  const { merged, counts, score, passed } = summarize(loadShardReports(opts.dir), opts.breakThreshold);
  writeMergedReports(merged, opts.jsonOut, opts.htmlOut);
  const line =
    `Merged mutation score ${score.toFixed(2)} ` +
    `(killed ${counts.killed}, timeout ${counts.timeout}, survived ${counts.survived}, ` +
    `no coverage ${counts.noCoverage}, ignored ${counts.ignored}, errors ${counts.errors})`;
  console.log(`Wrote merged reports to ${opts.jsonOut} and ${opts.htmlOut}`);
  if (!passed) {
    console.error(`${line} is below break threshold ${opts.breakThreshold}`);
    process.exit(1);
  }
  console.log(`${line} is greater than or equal to break threshold ${opts.breakThreshold}`);
}
