import { type SwiftScope } from "./xcuitest-phrases.js";
import type { SwiftStatement } from "./xcuitest-scan.js";
export type SwiftFlow = {
    exits: boolean;
    possibleExit: boolean;
    possibleTail: boolean;
};
export declare function swiftBranch(statement: SwiftStatement, scope: SwiftScope, previous: boolean | undefined): {
    read: boolean;
    certain: boolean;
    previous: boolean | undefined;
    control: boolean;
    header: boolean;
    exitsMethod: boolean;
};
export declare function repeatedSwiftGuard(statement: SwiftStatement): Set<SwiftStatement>;
export declare class SwiftControl {
    readonly flow: SwiftFlow;
    private compileDepth;
    private ifExits;
    private caseExits;
    private hasCases;
    private deadDirective;
    get conditional(): boolean;
    enter(statement: SwiftStatement): boolean;
    alternative(statement: SwiftStatement, bodyExits: boolean): boolean;
    finish(): SwiftFlow;
    observe(body: SwiftFlow): boolean;
}
