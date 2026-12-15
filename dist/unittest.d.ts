import type { TestFact, UnparsedTest } from "./types.js";
export type ReadUnittest = {
    parses: boolean;
    facts: TestFact[];
    unparsed: UnparsedTest[];
    tooManySteps: number[];
    supportHash?: string;
    supportUnits?: Record<string, {
        hash: string;
        refs: string[];
    }>;
};
export declare function readUnittest(path: string, source: string, maxItems?: number, localModule?: (module: string) => boolean): ReadUnittest;
