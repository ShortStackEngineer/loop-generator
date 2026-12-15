import { BigPicture } from "./01-big-picture";
import { SpecAnatomy } from "./02-spec-anatomy";
import { TrustModel } from "./05-trust-model";
import { EvaluatorDesign } from "./06-evaluator-design";
import type { ComponentType } from "react";

interface Lesson {
  id: string;
  title: string;
  intro: string;
  minutes: number;
  doc: string;
  extra?: [string, ComponentType];
}

export const lessons: Lesson[] = [
  {
    id: "big-picture",
    title: "Your first loop",
    minutes: 3,
    doc: "getting-started.html#delegate",
    intro:
      "A request fails three times before it succeeds. Your client should double the wait between attempts. Can the current test tell if it does?",
    extra: ["Explore the engine and its plug-ins", BigPicture],
  },
  {
    id: "spec-anatomy",
    title: "Define done",
    minutes: 4,
    doc: "authoring.html#goal",
    intro:
      "The first wait is 100 ms. Each subsequent wait should be twice as long. Write the three expected delays, then check both versions.",
    extra: ["Explore spec fields and success rules", SpecAnatomy],
  },
  {
    id: "evaluator-design",
    title: "Break your checks",
    minutes: 5,
    doc: "authoring.html#prove",
    intro:
      "A patch can pass by memorizing three numbers. Try a different starting delay and a permanent error. Strengthen the checks until both faulty patches fail.",
    extra: ["Practice judging other evaluators", EvaluatorDesign],
  },
  {
    id: "fixtures",
    title: "Verify your checks",
    minutes: 4,
    doc: "authoring.html#prove",
    intro:
      "A fixture is a saved implementation you can test repeatedly. Pair a known-good control with three different mistakes. Each mistake must fail for a reason you understand.",
  },
  {
    id: "prompting",
    title: "Help the agent",
    minutes: 4,
    doc: "getting-started.html#spec",
    intro:
      "Edit the task, then inspect both turns. Look for the original goal, the starting failure and the evidence from a patch that hard-codes the delays.",
  },
  {
    id: "trust-model",
    title: "Delegate responsibly",
    minutes: 5,
    doc: "trust.html#trust",
    intro:
      "You want the agent to change only retry.mjs. Keep the acceptance checks intact and require a fresh replay before trusting the result.",
    extra: ["Try tampering with the checks", TrustModel],
  },
  {
    id: "engine-mechanics",
    title: "Know when to stop",
    minutes: 4,
    doc: "debugging.html#classify",
    intro:
      "Stop after two identical turns without edits. Leave enough room to recognize four alternating patches. Then see what happens when a decision is missing.",
  },
  {
    id: "capstone",
    title: "Earn your green",
    minutes: 7,
    doc: "debugging.html#suspicious",
    intro:
      "A new outage lasts longer than three retries. The client must stop and propagate the last error. Run the challenge, inspect what escapes and repair your contract.",
  },
  {
    id: "challenge",
    title: "Break a passing solution",
    minutes: 6,
    doc: "challenge.html",
    intro: "The client must throw the last error after four failed attempts. Can you prove which one it threw?",
  },
];
