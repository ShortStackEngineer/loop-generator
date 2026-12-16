import { isDeepStrictEqual } from "node:util";
import type { Fault, Frame, Cases } from "./prompts";
import { proposalSchema } from "./schema";

// The retry adapter edits only known expressions in the trusted fixture.
// A proposed mutation never supplies source text, paths or commands.
function mutate(control: string, { mutation }: Fault) {
  function change(from: string, to: string) {
    if (control.split(from).length !== 2 || from === to) {
      throw new Error("Mutation requires one matching control expression: " + from);
    }
    return control.replace(from, to);
  }
  switch (mutation.type) {
    case "constant-delay": return change("wait(100 * 2 ** i)", `wait(${mutation.milliseconds})`);
    case "retry-limit": return change("i >= 3", `i >= ${mutation.retries}`);
    case "retry-permanent": return change("!error.transient || ", "");
    case "wait-on-permanent": return change("if (!error.transient ||", "if (!error.transient) wait(100); if (!error.transient ||");
  }
}

export function retainFaults(previous: Fault[], proposed: Fault[], frame: Frame, limit: number) {
  const faults = new Map(previous.map(f => [f.id, f]));
  for (const fault of proposed) {
    if (!frame.claims.some(c => c.id === fault.claim)) throw new Error("Unknown fault claim: " + fault.claim);
    const retained = faults.get(fault.id);
    if (retained && !isDeepStrictEqual(retained, fault)) throw new Error("Changed retained fault: " + fault.id);
    faults.set(fault.id, fault);
  }
  if (faults.size > limit) throw new Error("Fixture limit exceeded");
  return [...faults.values()];
}

export function materialize(frame: Frame, cases: Cases, faults: Fault[], control: string) {
  const proposal = proposalSchema.parse({
    ...frame,
    claims: frame.claims.map(c => ({
      ...c, case: cases.find(item => item.id === c.id)?.case,
      faults: faults.filter(f => f.claim === c.id).map(({ id, description }) => ({ id, description })),
    })),
  });
  const edits = Object.fromEntries(faults.map(f => [f.id, { "retry.cjs": mutate(control, f) }]));
  return { proposal, edits };
}
