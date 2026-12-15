export type Retry = (operation: () => string, wait: (ms: number) => void, base?: number) => string;
export function probe(retry: Retry, base: number, failure?: string): {calls: number; delays: number[]; result: string};
export function evaluate(retry: Retry, checks: {
  timing: boolean; schedule: number[]; variable: boolean; permanent: boolean; limit: boolean;
}): string[];
