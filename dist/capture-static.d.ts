import { type ResolvedModule } from "./extract.js";
import { readUnittest } from "./unittest.js";
import { type NameStatusEntry } from "./capture-paths.js";
import type { TestFact, TestChange, CdcScenario, UnparsedTest } from "./types.js";
export declare function pythonModuleResolver(list: () => ReadonlySet<string>): (fromPath: string) => (module: string) => boolean;
export declare function nativeHelperResolver(list: () => ReadonlySet<string>, read: (path: string) => string | undefined): (path: string) => {
    python: (module: string) => boolean;
    swift: (name: string) => boolean;
};
export declare function readStaticTests(path: string, source: string, maxItems: number, local?: {
    python: (module: string) => boolean;
    swift: (name: string) => boolean;
}): {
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
} | {
    cdc: never[];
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
type SourceOptions = {
    staticFile: boolean;
    maxItems: number;
    local: ReturnType<ReturnType<typeof nativeHelperResolver>>;
    browserImports: string[];
    resolve: (onLocated: (path: string) => void) => (specifier: string) => ResolvedModule | undefined;
    onLocated: (path: string) => void;
};
export declare function readTestSource(path: string, source: string, options: SourceOptions): {
    emptyLoop: undefined;
    plainTests: undefined;
    parses: true;
    facts: TestFact[];
    unparsed: UnparsedTest[];
    cdc: CdcScenario[];
    tooManySteps: number[];
} | {
    emptyLoop: undefined;
    plainTests: undefined;
    cdc: never[];
    parses: boolean;
    facts: TestFact[];
    unparsed: UnparsedTest[];
    tooManySteps: number[];
    supportHash?: string;
    supportUnits?: Record<string, {
        hash: string;
        refs: string[];
    }>;
} | {
    cdc: never[];
    tooManySteps: never[];
    parses: true;
    facts: TestFact[];
    unparsed: UnparsedTest[];
    emptyLoop?: number;
    plainTests?: number;
} | {
    cdc: never[];
    tooManySteps: never[];
    parses: false;
    facts: [];
    unparsed: [UnparsedTest];
};
export declare function noteNativeRead(support: Map<string, NativeSupport>, unread: Set<string>, path: string, extracted: {
    parses: boolean;
} & NativeSupport): void;
type SupportMap = ReadonlyMap<string, NativeSupport>;
type StaticFiles = {
    native: boolean;
    feature: boolean;
    before: TestFact[];
    after: TestFact[];
    unread: boolean;
    nativeSupport: [SupportMap, SupportMap];
};
export declare function supportFileChanges(entry: NameStatusEntry, files: StaticFiles, changes: TestChange[]): TestChange[];
export declare function importTarget(fromPath: string, specifier: string): string;
export declare function normalisePath(parts: string[]): string;
export declare function withFileMoves(changes: TestChange[], entries: NameStatusEntry[] | undefined, read: () => {
    fields: string[];
    complete: boolean;
}): TestChange[];
export declare function longestText(fact: TestFact): number;
export declare function mostItems(fact: TestFact): number;
type FocusRange = {
    path: string;
    start: number;
    end: number;
    call: string;
};
export declare function focusedRanges(path: string, source: string): FocusRange[];
export declare function withFocus(facts: TestFact[], ranges: FocusRange[], paths: Set<string>): TestFact[];
export declare function cdcField(cdc: CdcScenario[]): {
    cdcScenarios: CdcScenario[];
} | {
    cdcScenarios?: never;
};
type Units = NonNullable<ReturnType<typeof readUnittest>["supportUnits"]>;
export type NativeSupport = {
    supportHash?: string | undefined;
    supportUnits?: Units | undefined;
};
export declare function nativeSupportChanged(base: NativeSupport | undefined, head: NativeSupport | undefined, before: TestFact[], after: TestFact[]): boolean;
export declare function firstOf<T>(entries: T[], cap: number): {
    entries: T[];
    over?: {
        found: number;
        cap: number;
    };
};
export declare function noTestFilesRead(unread: (path: string) => boolean): {
    tests: never[];
    unparsed: never[];
    cdc: never[];
    newlyIgnored: never[];
    nativeSupport: Map<string, NativeSupport>;
    unread: (path: string) => boolean;
    source: () => undefined;
    readAsTest: () => boolean;
    isSupport: () => boolean;
    isScriptSupport: () => boolean;
    noTests: () => undefined;
    unconfiguredLibrary: () => undefined;
    unconfiguredFiles: Map<string, string>;
};
type UnreadAtRef = {
    unparsed: UnparsedTest[];
    source: (path: string) => string | undefined;
};
export declare function changedUnreadEntries({ code, from, to }: NameStatusEntry, base: UnreadAtRef, head: UnreadAtRef): UnparsedTest[];
export declare function namedTests(facts: TestFact[]): {
    tests: TestFact[];
    untitled: UnparsedTest[];
};
type TestFieldCap = {
    keeps: (count: number) => boolean;
    result: () => {
        found: number;
        cap: number;
        dropped: number;
    } | undefined;
};
export declare function fitTestFacts(tests: TestFact[], cap: number, { textCap, itemCap, incomplete, display, }: {
    textCap: TestFieldCap;
    itemCap: TestFieldCap;
    incomplete: Set<string>;
    display: (fact: TestFact) => TestFact;
}): {
    entries: TestFact[];
    fields: {
        testItems?: {
            found: number;
            cap: number;
            dropped: number;
        };
        testText?: {
            found: number;
            cap: number;
            dropped: number;
        };
        testsCut?: {
            found: number;
            cap: number;
        };
    };
};
export {};
