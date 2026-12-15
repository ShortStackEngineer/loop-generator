import { createHash } from "node:crypto";
import { copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { LoopSpec } from "./spec";
import type { guardCoverage } from "./evaluator-guard";

export function effectiveSpec(spec: LoopSpec): LoopSpec {
  if (!spec.profile || spec.profile === "explore") return spec;
  return { ...spec, limits: {
    maxDurationMs: 1800000, maxStagnantIterations: 3, maxDriverErrors: 2,
    ...spec.limits, baseline: "strict", specGuard: "error", evaluatorGuard: "error",
  }};
}

export function policyErrors(spec: LoopSpec, coverage: ReturnType<typeof guardCoverage>) {
  const errors: string[] = [];
  if (spec.profile === "autonomous") {
    if (spec.success.type !== "all-pass") errors.push("Autonomous runs require all-pass success");
    if (!spec.checkValidation) errors.push("Autonomous runs require checkValidation.manifest");
    if (!spec.editable?.length) errors.push("Declare editable files or directories");
    if (coverage.unguarded.length) errors.push("Unguarded checks: " + coverage.unguarded.join(", "));
    errors.push(...coverage.warnings);
    if (spec.evaluators.some(e => e.uses !== "command" || !e.options.timeoutMs)) {
      errors.push("Autonomous checks require command evaluators with timeouts");
    }
  }
  if (spec.profile === "supervised" || spec.profile === "autonomous") {
    if (!spec.evaluators.some(e => e.expectedFailure)) errors.push("Declare expectedFailure on an acceptance check");
  }
  return errors;
}

export function allowed(file: string, editable?: string[]) {
  return !editable || editable.some(entry => file === entry || file.startsWith(entry.replace(/\/$/, "") + "/"));
}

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
