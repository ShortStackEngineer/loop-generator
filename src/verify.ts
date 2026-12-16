import { LoopEngine, type EngineRegistries, type LoopReport } from "./core/engine";
import { silentLogger } from "./core/logger";
import { loadSpecFile, resolveWorkspaceDir } from "./core/spec";
import { lintSpec, type LintFinding } from "./lint";
import { createDefaultRegistries } from "./registry";

export interface VerifyFileOptions {
  strict?: boolean;
  registries?: EngineRegistries;
  signal?: AbortSignal;
}

export interface VerificationResult {
  ready: boolean;
  findings: LintFinding[];
  /** Absent when lint prevents execution. */
  report?: LoopReport;
}

/** Run the full CLI readiness path, including trusted host commands and driver preflight, without agent turns. */
export async function verifySpecFile(file: string, options: VerifyFileOptions = {}): Promise<VerificationResult> {
  const { spec, baseDir, file: specFile } = loadSpecFile(file);
  const registries = options.registries ?? createDefaultRegistries();
  const findings = lintSpec(spec, {
    workdir: resolveWorkspaceDir(spec, baseDir),
    file: specFile,
    known: {
      drivers: new Set(registries.drivers.keys()),
      evaluators: new Set(registries.evaluators.keys()),
    },
  });
  if (findings.some(f => f.severity === "error" || (options.strict && f.severity === "warn"))) {
    return { ready: false, findings };
  }

  const report = await new LoopEngine(registries, silentLogger).run(spec, {
    baseDir, specFile, verifyOnly: true, signal: options.signal,
  });
  return { ready: report.outcome === "ready", findings, report };
}
