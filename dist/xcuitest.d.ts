import type { TestFact, UnparsedTest } from "./types.js";
type ReadXcuitest = {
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
export declare function readXcuitest(path: string, source: string, maxItems?: number, localHelper?: (name: string) => boolean): ReadXcuitest;
export {};
