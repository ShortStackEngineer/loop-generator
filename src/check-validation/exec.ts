import { spawn } from "node:child_process";
import { captureCommandOutput } from "../core/command-output";
import { terminateProcessTree } from "../core/exec";

export { terminateProcessTree };

export interface RunCheckCommandOptions {
  cwd: string;
  env?: Record<string, string>;
  /** Hard timeout; always set by the manifest (default 10000). */
  timeoutMs: number;
  signal?: AbortSignal;
  /** Maximum string length for each of stdout, stderr and combined (default 1,000,000). */
  maxBuffer?: number;
}

export interface CheckCommandResult {
  /** Exit code, or null if killed by a signal / timeout / abort. */
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  /** stdout + stderr interleaved roughly in arrival order. */
  combined: string;
  durationMs: number;
  timedOut: boolean;
  aborted: boolean;
}

/** If close never follows a kill, settle anyway so the run can continue. */
const KILL_SETTLE_MS = 2_000;

/**
 * Run a trusted shell command and capture bounded output.
 *
 * Timeout and AbortSignal kill the ordinary process group (POSIX) or process
 * tree (Windows) and wait for cleanup so a descendant cannot keep running after
 * the deadline. Children that deliberately leave the group/tree are not a
 * security guarantee.
 */
export function runCheckCommand(
  command: string,
  opts: RunCheckCommandOptions,
): Promise<CheckCommandResult> {
  const start = Date.now();

  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error("aborted before start"));
      return;
    }

    let timedOut = false;
    let aborted = false;
    let settled = false;
    let stopping = false;
    let timeoutTimer: NodeJS.Timeout | undefined;
    let forceSettleTimer: NodeJS.Timeout | undefined;

    const child = spawn(command, {
      cwd: opts.cwd,
      shell: true,
      // New process group on POSIX so we can signal the whole tree.
      // Windows uses taskkill /T instead; detached there only detaches a console.
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...opts.env },
      windowsHide: true,
    });

    const output = captureCommandOutput(child, opts.maxBuffer);

    const cleanupTimers = (): void => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (forceSettleTimer) clearTimeout(forceSettleTimer);
      timeoutTimer = undefined;
      forceSettleTimer = undefined;
    };

    const resultFrom = (code: number | null, signal: NodeJS.Signals | null): CheckCommandResult => ({
      code,
      signal,
      ...output,
      durationMs: Date.now() - start,
      timedOut,
      aborted,
    });

    const settleResolve = (result: CheckCommandResult): void => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      opts.signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };

    const settleReject = (err: Error): void => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      opts.signal?.removeEventListener("abort", onAbort);
      reject(err);
    };

    const requestStop = (why: "timeout" | "abort"): void => {
      if (why === "timeout") timedOut = true;
      else aborted = true;
      if (stopping) return;
      stopping = true;
      void terminateProcessTree(child).finally(() => {
        if (settled) return;
        forceSettleTimer = setTimeout(() => {
          settleResolve(resultFrom(null, null));
        }, KILL_SETTLE_MS);
      });
    };

    const onAbort = (): void => requestStop("abort");
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    if (opts.timeoutMs > 0) {
      timeoutTimer = setTimeout(() => requestStop("timeout"), opts.timeoutMs);
    }

    if (opts.signal?.aborted) {
      requestStop("abort");
    }

    child.on("error", (err) => {
      // Timeout/abort kills can surface as errors on some platforms; those are
      // outcomes, not spawn failures.
      if (timedOut || aborted || opts.signal?.aborted) {
        settleResolve(resultFrom(null, null));
        return;
      }
      settleReject(err instanceof Error ? err : new Error(String(err)));
    });

    child.on("close", (code, signal) => {
      settleResolve(resultFrom(code, signal));
    });
  });
}
