import type { SwiftBlocks, SwiftClass, SwiftMethod } from "./xcuitest-blocks.js";
import { type SwiftCall, type SwiftScope } from "./xcuitest-phrases.js";
import { type SwiftStatement, type SwiftToken } from "./xcuitest-scan.js";
export declare function swiftSymbols(statements: SwiftStatement[]): Set<string>;
export declare function swiftHelperResolver(list: () => ReadonlySet<string>, read: (path: string) => string | undefined): (fromPath: string) => (name: string) => boolean;
export declare class SwiftCallbacks {
    private readonly index;
    private readonly inspect;
    private readonly assertions;
    constructor(index: SwiftBlocks, inspect: (method: SwiftMethod, owner: SwiftClass) => boolean);
    private asserts;
    carries(tokens: SwiftToken[], scope: SwiftScope, owner: SwiftClass): boolean;
    localNames(call: SwiftCall, scope: SwiftScope): string[];
    indirect(call: SwiftCall, scope: SwiftScope, owner: SwiftClass): boolean;
}
