import type { CapturedPathChange, RemovedLiteral, TestFact } from "./types.js";
export declare function isProductionText(path: string): boolean;
export declare function productionLiteralPaths(listed: {
    fields: string[];
    complete: boolean;
}, cap: number, isProduction: (path: string) => boolean): string[] | undefined;
type LiteralReads = {
    base: (path: string) => string | undefined;
    head: (path: string) => string | undefined;
    readHead: (paths: string[]) => void;
    patch: (path: string) => string | undefined;
    productionPaths: () => string[] | undefined;
};
export declare function collectRemovedLiterals(changes: CapturedPathChange[], reads: LiteralReads, tests: TestFact[]): RemovedLiteral[];
export declare function withLiteralLocations(tests: TestFact[], removed: RemovedLiteral[]): TestFact[];
export {};
