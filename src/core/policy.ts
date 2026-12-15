import { createHash } from "node:crypto";
import { copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Filesystem separation only. Drivers and commands still run with host permissions.
export function copyCandidate(source: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "loopgen-candidate-"));
  try {
    cpSync(source, dir, { recursive: true, filter(file) {
      if (file !== source && [".git", ".loopgen", "node_modules"].includes(path.basename(file))) return false;
      const info = lstatSync(file);
      if (!info.isDirectory() && !info.isFile()) throw new Error("Cannot isolate link or special file " + file);
      return true;
    }});
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

// No best-effort exclusions in autonomous runs. A partial inventory cannot
// demonstrate that the proposed patch stays within its declared edit scope.
export function candidateInventory(root: string) {
  const files = new Map<string, string>();
  function walk(dir: string) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, item.name);
      const rel = path.relative(root, abs).split(path.sep).join("/");
      if (item.isDirectory()) walk(abs);
      else if (item.isFile()) {
        if (files.size >= 5000) throw new Error("Candidate exceeds the 5000-file limit");
        files.set(rel, createHash("sha256").update(readFileSync(abs)).digest("hex") + ":" + lstatSync(abs).mode);
      } else throw new Error("Unsupported link or special file " + rel);
    }
  }
  walk(root);
  return files;
}

// Start from the original project. Only overlay the approved patch, leaving
// evaluator inputs sourced from the original even when they are directories.
export function prepareReplay(original: string, candidate: string, initial: Map<string, string>,
                              changes: string[]) {
  const dir = copyCandidate(original);
  try {
    const clean = candidateInventory(dir);
    if (initial.size !== clean.size || [...initial].some(([file, hash]) => clean.get(file) !== hash)) {
      throw new Error("Original inputs changed during the run");
    }
    const current = candidateInventory(candidate);
    for (const file of changes) {
      const destination = path.join(dir, file);
      if (!current.has(file)) rmSync(destination, { force: true });
      else {
        mkdirSync(path.dirname(destination), { recursive: true });
        copyFileSync(path.join(candidate, file), destination);
      }
    }
    return dir;
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
