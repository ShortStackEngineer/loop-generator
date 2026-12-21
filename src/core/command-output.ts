import type { ChildProcess } from "node:child_process";

/** Drain both pipes, keeping a separate prefix of each stream and their combined output. */
export function captureCommandOutput(child: ChildProcess, maxBuffer = 1_000_000) {
  const output = { stdout: "", stderr: "", combined: "" };

  function append(key: keyof typeof output, text: string): void {
    const remaining = maxBuffer - output[key].length;
    if (remaining > 0) output[key] += text.slice(0, remaining);
  }

  for (const stream of ["stdout", "stderr"] as const) {
    child[stream]?.setEncoding("utf8").on("data", (text: string) => {
      append(stream, text);
      append("combined", text);
    });
  }
  return output;
}
