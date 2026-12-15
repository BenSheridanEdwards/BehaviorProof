import type { Block } from "./unittest-blocks.js";
import { type Call, type Scope } from "./unittest-phrases.js";
export declare function writes(block: Block, name: string): boolean;
export declare function helperScope(helper: Block, call: Call, scope: Scope): Scope;
export declare function loopScope(scope: Scope, name: string, value: string[], body: Block): Scope;
export declare function localBindings(block: Block, scope: Scope): void;
