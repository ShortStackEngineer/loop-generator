import { z } from "zod";
import { isCleanWorkspaceRelativePath } from "../core/spec";

export const text = z.string().trim().min(1);
// IDs become shell arguments and directory names. Never interpolate free text.
export const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const workspacePath = z.string().refine(value => {
  if (!isCleanWorkspaceRelativePath(value)) return false;
  return value.split("/").every(part =>
    /^[a-zA-Z0-9_.-]+$/.test(part) && !part.endsWith(".") &&
    ![".git", ".loopgen", "node_modules"].includes(part.toLowerCase()));
}, "Expected a literal workspace-relative path");

function unique(values: string[], label: string) {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) throw new Error(`Duplicate ${label}: ${value}`);
    seen.add(value);
  }
}

export const runnerFiles = ["check.cjs", "cases.json"] as const;

// Trusted inputs are supplied separately from the model's proposal.
export const projectSchema = z.strictObject({
  version: z.literal(1),
  name: id,
  outcomes: z.array(z.strictObject({ id, description: text })).min(1),
  sources: z.array(z.strictObject({
    id, kind: z.enum(["observation", "requirement"]), content: text,
  })),
  editable: z.array(workspacePath).min(1),
  protectedInputs: z.array(workspacePath).default([]),
  approvedExclusions: z.array(text).default([]),
  driver: z.strictObject({ uses: text, options: z.record(z.string(), z.unknown()).default({}) }),
  timeoutMs: z.number().int().positive().max(2147483647).default(5000),
});

// The retry adapter runs a finite sequence of failures followed by success.
export const retryCase = z.strictObject({
  operation: z.literal("retry"),
  input: z.array(z.enum(["transient", "permanent"])).max(100),
  expected: z.strictObject({
    result: z.enum(["ok", "transient", "permanent"]),
    calls: z.number().int().positive(),
    delays: z.array(z.number().int().nonnegative()).optional(),
  }),
}).refine(({ input, expected }) => {
  const last = expected.calls - 1;
  return last <= input.length && (input[last] ?? "ok") === expected.result &&
    (!expected.delays || expected.delays.length === last);
}, "Expected result, calls and delays must match the scripted operation");

export const claim = z.strictObject({
  id, outcome: id, description: text, kind: z.enum(["behavior", "invariant"]),
  evidence: z.array(z.strictObject({ source: id, excerpt: text })).min(1),
  case: retryCase,
  faults: z.array(z.strictObject({ id, description: text })).min(1),
});

export const proposalSchema = z.strictObject({
  version: z.literal(1),
  claims: z.array(claim),
  questions: z.array(z.strictObject({ outcome: id, question: text })).default([]),
  assumptions: z.array(text).default([]),
  exclusions: z.array(text).default([]),
});

export type Project = z.infer<typeof projectSchema>;
export type Proposal = z.infer<typeof proposalSchema>;

export function validateProject(project: Project) {
  unique(project.outcomes.map(o => o.id), "outcome");
  unique(project.sources.map(s => s.id), "source");
  const paths = [...runnerFiles, ...project.protectedInputs, ...project.editable].map(p => p.toLowerCase());
  unique(paths, "workspace path");
  for (const file of paths) {
    if (paths.some(other => other.startsWith(file + "/"))) throw new Error("Overlapping workspace path: " + file);
  }
  if (!project.editable.includes("retry.cjs")) throw new Error("Retry adapter requires editable retry.cjs");
}

export function validateReferences(project: Project, proposal: Omit<Proposal, "claims"> & { claims: Omit<Proposal["claims"][number], "case">[] }) {
  validateProject(project);
  unique(proposal.claims.map(c => c.id), "claim");
  unique(proposal.claims.flatMap(c => c.faults.map(f => f.id)), "fault");
  const outcomes = new Set(project.outcomes.map(o => o.id));
  for (const item of [...proposal.claims, ...proposal.questions]) {
    if (!outcomes.has(item.outcome)) throw new Error("Unknown outcome: " + item.outcome);
  }
  for (const c of proposal.claims) {
    for (const { source, excerpt } of c.evidence) {
      const record = project.sources.find(s => s.id === source);
      if (!record) throw new Error("Unknown evidence source: " + source);
      if (!record.content.includes(excerpt)) throw new Error("Unmatched evidence excerpt for " + c.id);
    }
  }
}
