import { type Scope } from "./unittest-phrases.js";
import { type PythonStatement } from "./unittest-scan.js";
type Decision = boolean | undefined;
export declare function conditionLiteral(tokens: string[]): string | undefined;
export declare function condition(input: string[], scope: Scope, depth?: number): Decision;
export declare function branchBody(tokens: string[]): string[] | undefined;
export declare class PythonBranches {
    private readonly root;
    private readonly stack;
    private readonly remaining;
    constructor(root: Scope);
    private close;
    private selection;
    enter(statement: PythonStatement): {
        state: Decision;
        scope: Scope;
        body: undefined;
        header: PythonStatement | undefined;
    } | {
        state: Decision;
        scope: Scope;
        body: string[];
        header: PythonStatement;
    };
}
export {};
