import type { Block, PythonBlocks } from "./unittest-blocks.js";
import { type Scope } from "./unittest-phrases.js";
import { type PythonStatement } from "./unittest-scan.js";
export declare function importedHelpers(statements: PythonStatement[], index: PythonBlocks, localModule: (module: string) => boolean): (name: string, block: Block) => boolean;
export declare function helperName(name: string, scope: Scope): string;
export declare function carriesTestCase(tokens: string[], scope: Scope): boolean;
export declare function helperFor(name: string, walk: {
    current: Block;
    testClass: Block;
}, index: PythonBlocks): Block | undefined;
export declare function unittestNames(statements: PythonStatement[]): Map<string, string>;
export declare function canonical(name: string, names: Map<string, string>): string;
