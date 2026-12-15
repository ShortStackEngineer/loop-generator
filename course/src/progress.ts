import { z } from "zod";
import { settings, starter } from "./lab/model";

const key = "loopgen-retry-workshop-v2";
const schema = z.object({
  assisted: z.boolean().default(true),
  draft: settings,
  completed: z.array(z.number().int().min(0).max(8)),
  current: z.number().int().min(0).max(8),
});
export type Progress = z.infer<typeof schema>;
export const empty: Progress = { assisted: true, draft: starter, completed: [], current: 0 };

export function load(): Progress {
  try {
    const parsed = schema.parse(JSON.parse(localStorage.getItem(key) ?? "null"));
    return { ...parsed, completed: [...new Set(parsed.completed)] };
  } catch {
    return empty;
  }
}

export function save(progress: Progress) {
  try {
    localStorage.setItem(key, JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}
