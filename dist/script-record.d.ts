import type { ChangeRecord, ContractDelta, CodeReport, CapturedPathChange } from "./types.js";
export declare function scriptChanges(contract: ContractDelta): string[];
export declare function scriptDetails(record: ChangeRecord): string;
export declare function scriptFileLink(record: ChangeRecord, ref?: string): string;
export declare function scriptIntentChanges(record: ChangeRecord, contract: ContractDelta): string[];
export declare function scriptProofNote(record: ChangeRecord): string;
export declare function scriptReachSummary(code: CodeReport | undefined, changes: CapturedPathChange[]): string[];
export declare function scriptReachLines(code: CodeReport, changes: CapturedPathChange[]): string[];
export declare function scriptStatement(record: ChangeRecord, original: string): string;
