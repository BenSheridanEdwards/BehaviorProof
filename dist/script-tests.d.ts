import { type ExtractOptions, type ExtractedTests } from "./extract.js";
export declare function isScriptTestPath(path: string, patterns: readonly string[]): boolean;
export declare function isScriptSupportPath(path: string, candidate: string, patterns: readonly string[], testLike?: (path: string) => boolean): boolean;
export declare function readScriptTest(path: string, source: string, options?: ExtractOptions): ExtractedTests;
