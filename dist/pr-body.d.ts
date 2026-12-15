import type { BehaviourDeclaration } from "./types.js";
export declare function parseGivenWhenThen(line: string): BehaviourDeclaration | undefined;
export declare function parseBehaviourDeclarations(body: string): BehaviourDeclaration[];
export declare function unreadBehaviourLines(body: string): string[];
export declare function declaresNoBehaviourChange(body: string): boolean;
export declare function parseE2ESupportChanges(body: string): string[];
