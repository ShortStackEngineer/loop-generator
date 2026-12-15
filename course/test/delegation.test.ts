import { describe, expect, it, vi, afterEach } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import { parse } from "yaml";
import { canAccept, evidence, localPrompt, reviews, revision } from "../src/lab/delegation";
import { archive, grade, prerequisites, starter } from "../src/lab/model";
import { skillPack } from "../src/lab/skills";
import { lessons } from "../src/modules";
import { load, save } from "../src/progress";

afterEach(() => vi.unstubAllGlobals());

describe("skill-assisted workshop", () => {
  it("ships all six skill folders with their references and valid names", () => {
    const pack = unzipSync(skillPack());
    for (const name of [
      "create-loop",
      "frame-app",
      "frame-checks",
      "author-loop",
      "debug-loop",
      "add-driver",
    ]) {
      const folder = "skills/" + name + "/";
      const body = strFromU8(pack[folder + "SKILL.md"]!);
      expect(parse(body.split("---")[1]!)).toMatchObject({ name, description: expect.any(String) });
      if (name !== "create-loop") expect(pack[folder + "reference.md"]).toBeDefined();
    }
    expect(Object.keys(pack)).toHaveLength(11);
  });
  it("generates a scoped prompt for every lesson without agent-specific syntax", () => {
    expect(reviews).toHaveLength(lessons.length);
    reviews.forEach(({ skill }, i) => {
      const text = localPrompt(i, "My goal");
      expect(text.startsWith(`Use the ${skill} skill.`)).toBe(true);
      expect(text).toContain("My goal");
      expect(text).not.toMatch(/retry client|retry.mjs|outage/);
      expect(text).toContain("Stop for review");
    });
  });
  it("starts new workshops on the assisted path", () => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    expect(load().assisted).toBe(true);
  });
  it("keeps earlier drafts and remembers a manual path choice", () => {
    let stored = JSON.stringify({ current: 3, completed: [0, 1], draft: starter });
    vi.stubGlobal("localStorage", {
      getItem: () => stored,
      setItem: (_: string, s: string) => {
        stored = s;
      },
    });
    expect(load()).toMatchObject({ current: 3, completed: [0, 1], assisted: true });
    save({ ...load(), assisted: false });
    expect(load()).toMatchObject({ draft: starter, assisted: false });
  });
  it("restores optional completion without changing the eight core lessons", () => {
    const progress = { current: 8, completed: [0, 7, 8], draft: starter, assisted: false };
    vi.stubGlobal("localStorage", { getItem: () => JSON.stringify(progress) });
    expect(load()).toEqual(progress);
    expect(lessons[8]?.id).toBe("challenge");
  });
  it("requires both outage repairs before the same project can be exported", () => {
    expect(canAccept(3, { ...starter, ...revision(3, starter) })).toBe(false);
    let d = starter;
    for (let i = 0; i < 7; i++) {
      d = { ...d, ...revision(i, d) };
      expect(evidence(i, d)).toBeTruthy();
      expect(canAccept(i, d)).toBe(true);
    }
    expect(d).toEqual({ ...starter, ...prerequisites(7) });
    expect(grade(d).passed).toBe(false);
    expect(() => archive({ ...d, limit: true })).toThrow();
    const fixed = { ...d, fixtures: [...d.fixtures, "extra" as const] };
    expect(() => archive(fixed)).toThrow();
    expect(unzipSync(archive({ ...fixed, limit: true }))["my-first-loop/task.loop.yaml"]).toBeDefined();
  });
});
