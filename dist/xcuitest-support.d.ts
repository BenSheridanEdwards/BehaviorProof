import type { TestFact, UnparsedTest } from "./types.js";
import type { SwiftBlocks } from "./xcuitest-blocks.js";
import type { SwiftStatement } from "./xcuitest-scan.js";
type Units = Record<string, {
    hash: string;
    refs: string[];
}>;
export declare function swiftSupportUnits(context: {
    path: string;
    index: SwiftBlocks;
    statements: SwiftStatement[];
    facts: TestFact[];
    unparsed: UnparsedTest[];
    hash: string;
}): Units;
export {};
