import { readStaticTests } from "./capture-static.js";
import { type ExtractOptions } from "./extract.js";
import type { IgnoredPath, TestFact, TestChange } from "./types.js";
import type { BehaviorProofConfig } from "./artifact.js";
import { type NameStatusEntry } from "./capture-paths.js";
export declare function scriptSourceChanges(changes: TestChange[], tests: TestFact[], entries: NameStatusEntry[], sources: {
    base: (path: string) => string | undefined;
    head: (path: string) => string | undefined;
    diff: (path: string, previousPath?: string) => string;
}): TestChange[];
export declare function scriptAdapter(path: string, playwright: boolean, config: BehaviorProofConfig, head: BehaviorProofConfig): {
    script: boolean;
    leftScriptScope: boolean;
};
export declare function scriptFactChanges(baseTests: TestFact[], headTests: TestFact[], changedPaths: Set<string>): TestChange[];
export declare function packageCompanions(path: string, source: string | undefined): string[];
export declare function readCandidateTest(path: string, source: string, adapter: {
    staticFile: boolean;
    local?: Parameters<typeof readStaticTests>[3];
    script: boolean;
    items: number;
    options: ExtractOptions;
}): {
    focused: never[];
    emptyLoop: undefined;
    plainTests: undefined;
    parses: true;
    facts: TestFact[];
    unparsed: import("./types.js").UnparsedTest[];
    cdc: import("./types.js").CdcScenario[];
    tooManySteps: number[];
} | {
    focused: never[];
    emptyLoop: undefined;
    plainTests: undefined;
    cdc: never[];
    parses: boolean;
    facts: TestFact[];
    unparsed: import("./types.js").UnparsedTest[];
    tooManySteps: number[];
    supportHash?: string;
    supportUnits?: Record<string, {
        hash: string;
        refs: string[];
    }>;
} | {
    focused: {
        path: string;
        start: number;
        end: number;
        call: string;
    }[];
    cdc: never[];
    tooManySteps: never[];
    parses: true;
    facts: TestFact[];
    unparsed: import("./types.js").UnparsedTest[];
    emptyLoop?: number;
    plainTests?: number;
} | {
    focused: {
        path: string;
        start: number;
        end: number;
        call: string;
    }[];
    cdc: never[];
    tooManySteps: never[];
    parses: false;
    facts: [];
    unparsed: [import("./types.js").UnparsedTest];
};
export declare function hiddenCount(hidden: ReturnType<typeof readCandidateTest>): number;
export declare function scriptDiffArgs(refs: {
    baseRef: string;
    headRef: string;
}, path: string, previousPath?: string): string[];
export declare function boundedScriptDiff(patch: {
    text: string;
    complete: boolean;
}): string;
export declare function ignoredEntry(path: string, hidden: Parameters<typeof hiddenCount>[0], leftScriptScope: boolean): IgnoredPath;
export declare function scriptLaunchOptions(script: boolean, path: string, read: (path: string) => string | undefined): ExtractOptions;
