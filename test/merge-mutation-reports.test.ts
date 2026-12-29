import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  collectCounts,
  EXPECTED_SHARDS,
  loadShardReports,
  mergeReports,
  mutationScore,
  summarize,
  writeMergedReports,
} from "../scripts/merge-mutation-reports.mjs";

function report(files: Record<string, Array<{ status: string }>>) {
  return {
    schemaVersion: "1.0",
    files: Object.fromEntries(
      Object.entries(files).map(([file, mutants]) => [file, { mutants }]),
    ),
  };
}

describe("merge-mutation-reports", () => {
  it("combines shard files and scores killed plus timeout as detected", () => {
    const merged = mergeReports([
      report({ "src/a.ts": [{ status: "Killed" }, { status: "Survived" }] }),
      report({ "src/b.ts": [{ status: "Timeout" }, { status: "NoCoverage" }, { status: "Ignored" }] }),
    ]);
    const counts = collectCounts(merged);
    expect(counts).toMatchObject({
      killed: 1,
      timeout: 1,
      survived: 1,
      noCoverage: 1,
      ignored: 1,
      detected: 2,
      undetected: 2,
    });
    expect(mutationScore(counts)).toBe(50);
    expect(summarize([
      report({ "src/a.ts": [{ status: "Killed" }, { status: "Killed" }, { status: "Survived" }] }),
    ], 70).passed).toBe(false);
  });

  it("rejects overlapping shard files", () => {
    expect(() => mergeReports([
      report({ "src/a.ts": [{ status: "Killed" }] }),
      report({ "src/a.ts": [{ status: "Survived" }] }),
    ])).toThrow(/Duplicate mutated file/);
  });

  it("refuses to score a partial shard set", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mutation-shards-"));
    try {
      writeFileSync(
        path.join(dir, "core-engine.json"),
        JSON.stringify(report({ "src/core/engine.ts": [{ status: "Killed" }] })),
      );
      expect(() => loadShardReports(dir)).toThrow(/Missing shard reports: core.json, drivers.json, checks.json, rest.json/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads every expected shard and writes merged JSON and HTML reports", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mutation-shards-"));
    try {
      for (const [index, shard] of EXPECTED_SHARDS.entries()) {
        writeFileSync(
          path.join(dir, `${shard}.json`),
          JSON.stringify(report({ [`src/${shard}.ts`]: [{ status: index === 0 ? "Survived" : "Killed" }] })),
        );
      }
      const reports = loadShardReports(dir);
      expect(reports).toHaveLength(EXPECTED_SHARDS.length);
      const { merged, score, passed } = summarize(reports, 70);
      expect(score).toBe(80);
      expect(passed).toBe(true);

      const jsonOut = path.join(dir, "mutation.json");
      const htmlOut = path.join(dir, "mutation.html");
      writeMergedReports(merged, jsonOut, htmlOut);
      const saved = JSON.parse(readFileSync(jsonOut, "utf8"));
      expect(Object.keys(saved.files).sort()).toEqual(EXPECTED_SHARDS.map((shard) => `src/${shard}.ts`).sort());
      const html = readFileSync(htmlOut, "utf8");
      expect(html).toContain("mutation-test-report-app");
      expect(html).toContain("src/core-engine.ts");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
