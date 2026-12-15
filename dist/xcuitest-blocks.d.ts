import type { SwiftCall } from "./xcuitest-phrases.js";
import { type SwiftStatement, type SwiftToken } from "./xcuitest-scan.js";
export type SwiftMethod = {
    name: string;
    statement: SwiftStatement;
    attributes: SwiftStatement[];
    params: SwiftToken[][];
    owner?: SwiftClass;
    conditional: boolean;
};
export type SwiftClass = {
    name: string;
    kind: string;
    bases: string[];
    methods: Map<string, SwiftMethod>;
    fields: SwiftStatement[];
    statement: SwiftStatement;
    conditional: boolean;
};
export declare class SwiftBlocks {
    readonly classes: Map<string, SwiftClass>;
    readonly functions: Map<string, SwiftMethod>;
    private readonly chains;
    private readonly methodMaps;
    readonly extensions: SwiftClass[];
    private readonly pendingExtensions;
    constructor(statements: SwiftStatement[]);
    private collect;
    private addBlock;
    private checkBody;
    private directiveDepth;
    private addMethod;
    private addClass;
    lineage(owner: SwiftClass, active?: Set<SwiftClass>): SwiftClass[];
    isTestClass(owner: SwiftClass): boolean;
    unresolved(owner: SwiftClass): boolean;
    methods(owner: SwiftClass): Map<string, SwiftMethod>;
    helpers(owner: SwiftClass, name: string): SwiftMethod[];
    helper(owner: SwiftClass, call: SwiftCall): SwiftMethod | undefined;
    unresolvedBases(owner: SwiftClass): string[];
    tests(maxItems: number): {
        owner: SwiftClass;
        method: SwiftMethod;
        testClass: boolean;
    }[];
    lifecycle(owner: SwiftClass): SwiftMethod[];
}
