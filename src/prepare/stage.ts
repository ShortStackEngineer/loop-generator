import { createHash } from "node:crypto";
import { cpSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readBoundedFile, treeHashes } from "../check-validation/inventory";
import type { CompiledProposal } from "./compile";
import type { Project } from "./schema";

export interface ValidationFiles {
  sourceDir: string;
  controlDir?: string;
  runnerFile: string;
  outputDir: string;
  /** Fault ID -> replacement text for existing, explicitly editable files. */
  faults: Record<string, Record<string, string>>;
}

export function digest(content: string) {
  return createHash("sha256").update(content).digest("hex");
}

export function outputPath(files: ValidationFiles) {
  const out = path.resolve(files.outputDir);
  const target = path.join(realpathSync(path.dirname(out)), path.basename(out));
  const roots = [files.sourceDir, ...(files.controlDir ? [files.controlDir] : [])].map(dir => {
    if (!lstatSync(dir).isDirectory()) throw new Error("Expected a directory without links: " + dir);
    return realpathSync(dir);
  });
  roots.push(target);
  for (const [index, root] of roots.entries()) {
    for (const [otherIndex, other] of roots.entries()) {
      if (index === otherIndex) continue;
      const relative = path.relative(root, other);
      if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) {
        throw new Error("Overlapping preparation paths: " + root);
      }
    }
  }
  assertUnused(target);
  return target;
}

export function assertUnused(target: string) {
  if (lstatSync(target, { throwIfNoEntry: false })) throw new Error("Output already exists: " + target);
}

function snapshot(dir: string) {
  const hashes = treeHashes(dir);
  for (const file of Object.keys(hashes)) {
    if (file.split("/").some(part => [".git", ".loopgen", "node_modules"].includes(part))) {
      throw new Error("Use a self-contained source or control without " + file);
    }
  }
  return hashes;
}

function install(dir: string, name: string, data: string) {
  const target = path.join(dir, name);
  if (!lstatSync(target, { throwIfNoEntry: false })) writeFileSync(target, data, { flag: "wx" });
  else if (readFileSync(target, "utf8") !== data) throw new Error("Conflicting protected file: " + name);
}

/** Stage once. The engine makes fresh copies of each fixture and target on every verification. */
export function stageDraft(dir: string, files: ValidationFiles & { controlDir: string }, project: Project,
                           draft: CompiledProposal) {
  const runner = readBoundedFile(files.runnerFile);
  if (!runner.ok) throw new Error(runner.reason);
  const runnerText = runner.buffer.toString("utf8");
  const source = snapshot(files.sourceDir);
  const control = snapshot(files.controlDir);
  const variants = draft.manifest.counterexamples;
  if (Object.keys(files.faults).some(id => !variants.some(v => v.id === id))) {
    throw new Error("Unexpected fault variant");
  }
  for (const { id } of variants) {
    if (!Object.hasOwn(files.faults, id)) throw new Error("Missing fault: " + id);
    const edits = Object.entries(files.faults[id]!);
    if (!edits.length) throw new Error("Empty fault: " + id);
    for (const [file, content] of edits) {
      if (!project.editable.includes(file) || !Object.hasOwn(control, file) || typeof content !== "string") {
        throw new Error("Unauthorized fault edit: " + file);
      }
      if (digest(content) === control[file]) throw new Error("Unchanged fault: " + id);
    }
  }

  const target = path.join(dir, draft.spec.workspace.dir);
  const good = path.join(dir, draft.manifest.control.dir);
  function copy(from: string, to: string, hashes: Record<string, string>) {
    cpSync(from, to, { recursive: true, force: false, errorOnExist: true });
    if (!isDeepStrictEqual(treeHashes(to), hashes)) throw new Error("Changed during copy: " + from);
    install(to, "check.cjs", runnerText);
    install(to, "cases.json", draft.casesJson);
  }
  copy(files.sourceDir, target, source);
  copy(files.controlDir, good, control);
  const expected = treeHashes(target);
  const guards = new Set(draft.spec.evaluators.flatMap(e => e.guard ?? []));
  function compareProtected(root: string) {
    const actual = treeHashes(root);
    for (const file of guards) {
      if (!Object.hasOwn(expected, file) || expected[file] !== actual[file]) {
        throw new Error("Missing or mismatched protected input: " + file);
      }
    }
  }
  compareProtected(good);
  for (const variant of variants) {
    const root = path.join(dir, variant.dir);
    cpSync(good, root, { recursive: true });
    for (const [file, data] of Object.entries(files.faults[variant.id]!)) writeFileSync(path.join(root, file), data);
    compareProtected(root);
  }
  writeFileSync(path.join(dir, "checks.yaml"), draft.checksYaml);
  writeFileSync(path.join(dir, "task.loop.yaml"), draft.specYaml);
  const hashes = treeHashes(dir);
  return {
    hashes, sourceDigest: digest(JSON.stringify(Object.entries(source).sort())),
    assertUnchanged() {
      const current = readBoundedFile(files.runnerFile);
      if (!current.ok || current.hash !== runner.hash || !isDeepStrictEqual(snapshot(files.sourceDir), source) ||
          !isDeepStrictEqual(snapshot(files.controlDir), control) || !isDeepStrictEqual(treeHashes(dir), hashes)) {
        throw new Error("Preparation inputs changed during verification");
      }
    },
  };
}
