import type { Block } from "./unittest-blocks.js";
import type { Inspection } from "./unittest-inspect.js";
import { type Scope } from "./unittest-phrases.js";
import { type PythonStatement } from "./unittest-scan.js";
type ExitContext = {
    statement: PythonStatement;
    header?: PythonStatement | undefined;
    scope: Scope;
    conditional: boolean;
};
export declare class PythonFlow {
    private returnTail;
    private readonly loopTails;
    get possibleTail(): boolean;
    finished: boolean;
    private possibleExit;
    private deadIndent;
    private readonly repeated;
    private readonly guards;
    private readonly mainGuards;
    constructor(block: Block);
    enter(statement: PythonStatement): boolean;
    observe(result: Inspection): void;
    repeats(tokens: string[], statement: PythonStatement): boolean;
    private repeatsInline;
    exit(tokens: string[], context: ExitContext, result: Inspection): boolean;
}
export {};
