import type { Block, PythonBlocks } from "./unittest-blocks.js";
export type Inspection = {
    steps: Map<string, number>;
    interactions: Set<string>;
    assertions: Map<string, number>;
    expectations: Set<string>;
    setup: Set<string>;
    stepHelpers: Record<string, string>;
    reached: Set<Block>;
    cost: number;
    unread: {
        line: number;
        reason: string;
    }[];
    unreadOutcome: boolean;
    unreadImport: boolean;
    skipped?: string;
};
export declare class PythonInspector {
    private readonly index;
    private readonly imported;
    private readonly cache;
    private fileBudget;
    private readonly sizes;
    constructor(index: PythonBlocks, imported?: (name: string, block: Block) => boolean);
    private spend;
    read(block: Block, testClass: Block, conditional?: boolean): Inspection;
    private follow;
    private unreadImport;
    private hashReachable;
    private statement;
    private argument;
    private expectedRaise;
    private assertionContext;
    private literalLoop;
    private contextStatements;
    private inspect;
}
