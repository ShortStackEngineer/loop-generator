import { spawn, type ChildProcess } from "node:child_process";
import { captureCommandOutput } from "./command-output";

export interface RunCommandOptions {
  cwd: string;
  env?: Record<string, string>;
  /** Hard timeout for the command itself (separate from the iteration timeout). */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Maximum string length for each of stdout, stderr and combined (default 1,000,000). */
  maxBuffer?: number;
}

export interface RunCommandResult {
  /** Exit code, or null if killed by a signal. */
  code: number | null;
  /** Signal that killed the process, if any. */
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  /** stdout + stderr interleaved roughly in arrival order. */
  combined: string;
  durationMs: number;
  timedOut: boolean;
}

/** If close never follows a kill, settle anyway so the caller can continue. */
const KILL_SETTLE_MS = 2_000;

/**
 * Terminate an ordinary shell and its descendants.
 *
 * POSIX: the command is spawned as a new process-group leader (`detached`);
 * `kill(-pid, SIGKILL)` reaps the group, including typical grandchildren.
 *
 * Windows: `taskkill /T /F` ends the console process tree recorded for that
 * PID. Limits: processes that break away from the tree (`CREATE_BREAKAWAY_FROM_JOB`,
 * a fully detached spawn, scheduled tasks, WMI-started work) are not guaranteed
 * to stop — same class of escape as a POSIX child that calls `setsid()`.
 *
 * This is a trusted-command runner, not a security sandbox.
 */
export async function terminateProcessTree(child: ChildProcess): Promise<void> {
  const pid = child.pid;
  if (pid === undefined || pid <= 0) {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone or never started */
    }
    return;
  }

  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      const killer = spawn("taskkill", ["/F", "/T", "/PID", String(pid)], {
        windowsHide: true,
        stdio: "ignore",
      });
      const done = (): void => resolve();
      killer.once("close", done);
      killer.once("error", () => {
        try {
          child.kill();
        } catch {
          /* already gone */
        }
        done();
      });
    });
    return;
  }

  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }
}

/**
 * Run a shell command and capture its output. Uses `shell: true` so specs can
 * use familiar one-liners like `npm test && npm run lint`.
 *
 * Timeout and AbortSignal kill the ordinary process group (POSIX) or process
 * tree (Windows). Killing only the shell leaves grandchildren holding the
 * stdio pipes, so the call would otherwise wait for those descendants to exit.
 */
export function runCommand(command: string, opts: RunCommandOptions): Promise<RunCommandResult> {
  const start = Date.now();

  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error("aborted before start"));
      return;
    }

    const child = spawn(command, {
      cwd: opts.cwd,
      shell: true,
      // New process group on POSIX so timeout/abort can reap descendants.
      detached: process.platform !== "win32",
      env: { ...process.env, ...opts.env },
      windowsHide: true,
    });

    const output = captureCommandOutput(child, opts.maxBuffer);
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let stopping = false;
    let timer: NodeJS.Timeout | undefined;
    let forceSettleTimer: NodeJS.Timeout | undefined;

    const cleanup = (): void => {
      if (timer) clearTimeout(timer);
      if (forceSettleTimer) clearTimeout(forceSettleTimer);
      timer = undefined;
      forceSettleTimer = undefined;
      opts.signal?.removeEventListener("abort", onAbort);
    };

    const resultFrom = (code: number | null, signal: NodeJS.Signals | null): RunCommandResult => ({
      code,
      signal,
      ...output,
      durationMs: Date.now() - start,
      timedOut,
    });

    const settleReject = (err: unknown): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const settleResolve = (result: RunCommandResult): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const abortError = (): Error => {
      const err = new Error("This operation was aborted");
      err.name = "AbortError";
      return err;
    };

    const requestStop = (why: "timeout" | "abort"): void => {
      if (why === "timeout") timedOut = true;
      else aborted = true;
      if (stopping) return;
      stopping = true;
      void terminateProcessTree(child).finally(() => {
        if (settled) return;
        forceSettleTimer = setTimeout(() => {
          if (aborted) settleReject(abortError());
          else settleResolve(resultFrom(null, null));
        }, KILL_SETTLE_MS);
      });
    };

    const onAbort = (): void => requestStop("abort");
    opts.signal?.addEventListener("abort", onAbort, { once: true });

    if (opts.timeoutMs) {
      timer = setTimeout(() => requestStop("timeout"), opts.timeoutMs);
    }

    if (opts.signal?.aborted) requestStop("abort");

    child.on("error", (err) => {
      // Timeout/abort kills can surface as errors on some platforms; those are
      // outcomes, not spawn failures.
      if (aborted || opts.signal?.aborted) {
        settleReject(err);
        return;
      }
      if (timedOut) {
        settleResolve(resultFrom(null, null));
        return;
      }
      settleReject(err);
    });

    child.on("close", (code, signal) => {
      if (aborted || opts.signal?.aborted) {
        settleReject(abortError());
        return;
      }
      settleResolve(resultFrom(code, signal));
    });
  });
}

/** Keep the last `maxChars` of text (commands fail at the end far more often). */
export function tail(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `…[${text.length - maxChars} earlier chars omitted]…\n${text.slice(-maxChars)}`;
}
