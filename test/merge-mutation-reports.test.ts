import { describe, expect, it } from "vitest";
import { collectCounts, mergeReports, mutationScore, summarize } from "../scripts/merge-mutation-reports.mjs";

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
});
