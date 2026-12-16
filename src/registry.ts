import { Registry } from "./core/registry";
import type { EngineRegistries } from "./core/engine";
import type { AgentDriver } from "./drivers/types";
import type { Evaluator } from "./evaluators/types";
import type { TaskType } from "./tasks/types";
import type { Observer } from "./observers/types";
import { jsonlObserver } from "./observers/jsonl";
import { otlpObserver } from "./observers/otlp";
import { mockDriver } from "./drivers/mock";
import { claudeAgentSdkDriver } from "./drivers/claude-agent-sdk";
import { grokDriver } from "./drivers/grok";
import { acpDriver } from "./drivers/acp";
import { codexDriver } from "./drivers/codex";
import { githubCopilotDriver } from "./drivers/github-copilot";
import { opencodeDriver } from "./drivers/opencode";
import { antigravityDriver } from "./drivers/antigravity";
import { cursorDriver } from "./drivers/cursor";
import { commandEvaluator } from "./evaluators/command";
import { experimentEvaluator } from "./evaluators/experiment";
import { builtinTaskTypes } from "./tasks/builtin";

export function createDriverRegistry(): Registry<AgentDriver> {
  const r = new Registry<AgentDriver>("driver", (d) => d.name);
  r.register(mockDriver);
  r.register(claudeAgentSdkDriver);
  r.register(grokDriver);
  r.register(acpDriver);
  r.register(codexDriver);
  r.register(githubCopilotDriver);
  r.register(opencodeDriver);
  r.register(antigravityDriver);
  r.register(cursorDriver);
  return r;
}

export function createEvaluatorRegistry(): Registry<Evaluator> {
  const r = new Registry<Evaluator>("evaluator", (e) => e.type);
  r.register(commandEvaluator);
  r.register(experimentEvaluator);
  return r;
}

export function createTaskRegistry(): Registry<TaskType> {
  const r = new Registry<TaskType>("task type", (t) => t.type);
  for (const t of builtinTaskTypes) r.register(t);
  return r;
}

export function createObserverRegistry(): Registry<Observer> {
  const r = new Registry<Observer>("observer", (o) => o.name);
  r.register(jsonlObserver);
  r.register(otlpObserver);
  return r;
}

/** All registries pre-populated with the built-in plug-ins. */
export function createDefaultRegistries(): EngineRegistries {
  return {
    drivers: createDriverRegistry(),
    evaluators: createEvaluatorRegistry(),
    tasks: createTaskRegistry(),
    observers: createObserverRegistry(),
  };
}
