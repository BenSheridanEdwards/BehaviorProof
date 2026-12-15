import type { UnparsedTest } from "./types.js";
import { type PythonStatement } from "./unittest-scan.js";
export type Block = {
    name: string;
    kind: "class" | "def";
    header: PythonStatement;
    body: PythonStatement[];
    own: PythonStatement[];
    decorators: PythonStatement[];
    parent?: Block;
};
export declare class PythonBlocks {
    private readonly statements;
    readonly all: Block[];
    readonly owners: Map<PythonStatement, Block>;
    readonly members: Map<Block | undefined, Map<string, Block>>;
    private readonly bases;
    private readonly methodMaps;
    private readonly lifecycleBlocks;
    private readonly orders;
    readonly testClasses: Set<Block>;
    private budget;
    private readonly selections;
    constructor(statements: PythonStatement[]);
    private selectDeclarations;
    ancestors(block: Block): Block[];
    private readonly nameMaps;
    namesFor(block: Block): Map<string, string>;
    asyncSkip(method: Block, block: Block): string | undefined;
    private hasAsyncBase;
    private isTestClass;
    lineage(block: Block): Block[];
    methodMap(owner: Block): Map<string, Block>;
    methods(owner: Block): Block[];
    lifecycle(owner: Block): Block[];
    private unresolved;
    private declarationCounts;
    private deleted;
    private classScope;
    private noteBases;
    private noteMethods;
    private testMethods;
    tests(path: string, unparsed: UnparsedTest[], maxItems: number): {
        owner: Block;
        block: Block;
    }[];
}
export declare function runtimeTestName(statement: PythonStatement, index: PythonBlocks): boolean;
