import type { AgentUsage, FeedbackSummary } from "../drivers/types";
import type { TaskType } from "../tasks/types";
import type { BaselineReport } from "./engine";
import type { LoopSpec } from "./spec";
import { buildFeedback } from "./feedback";

/** The exact prompt sent to a driver, before driver-specific formatting. */
export function buildTurnPrompt(args: {
  spec: LoopSpec;
  taskType: TaskType;
  initial: string;
  iteration: number;
  maxIterations: number;
  guardedRels: string[];
  totalUsage: AgentUsage;
  elapsedMs: number;
  baseline?: BaselineReport;
  feedback?: FeedbackSummary;
}) {
  const {
    spec,
    taskType,
    initial,
    iteration: i,
    maxIterations,
    guardedRels,
    totalUsage,
    elapsedMs,
    baseline,
    feedback,
  } = args;
  const context =
    i === 0
      ? baseline
        ? "Baseline before any edits:\n" +
          buildFeedback(baseline.evaluations, baseline, { maxChars: spec.limits.maxFeedbackChars }).text
        : ""
      : taskType.buildIterationPrompt(spec, feedback!);
  return [
    initial,
    initial.includes(spec.requirements.trim()) ? "" : spec.requirements,
    spec.editable ? "Editable paths: " + spec.editable.join(", ") : "",
    guardedRels.length
      ? "Protected inputs: " +
        guardedRels.slice(0, 80).join(", ") +
        (guardedRels.length > 80 ? " (partial list)" : "")
      : "",
    `Iterations left including this one: ${maxIterations - i}`,
    spec.limits.maxCostUsd
      ? `Cost threshold $${spec.limits.maxCostUsd}, reported $${totalUsage.costUsd ?? 0}`
      : "",
    spec.limits.maxTokens
      ? `Token threshold ${spec.limits.maxTokens}, reported ${(totalUsage.inputTokens ?? 0) + (totalUsage.outputTokens ?? 0)}`
      : "",
    spec.limits.maxDurationMs ? `Time left: ${Math.max(0, spec.limits.maxDurationMs - elapsedMs)} ms` : "",
    context,
  ]
    .filter(Boolean)
    .join("\n\n");
}
