import type { CdcScenario, TestFact, UnparsedTest } from "./types.js";
export type ReadFeature = {
    parses: true;
    facts: TestFact[];
    unparsed: UnparsedTest[];
    cdc: CdcScenario[];
    tooManySteps: number[];
} | {
    parses: false;
    facts: [];
    unparsed: [UnparsedTest];
    cdc: [];
    tooManySteps: [];
};
export declare function isFeaturePath(path: string): boolean;
type Keyword = "Given" | "When" | "Then";
export declare function keywords(steps: string[]): Keyword[];
export declare function readFeature(path: string, source: string, maxSteps?: number): ReadFeature;
export {};
