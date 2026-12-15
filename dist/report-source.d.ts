import type { SuiteSummary } from "./types.js";
import type { ChangeRecord } from "./types.js";
export declare function renderSource(record: ChangeRecord, shown: Set<ChangeRecord>, indent?: string): string;
export declare function budgetedSource(records: ChangeRecord[]): Set<ChangeRecord>;
export declare function suiteGrades(suite: SuiteSummary | undefined): string;
export declare function heldBackNote(records: ChangeRecord[], shown: Set<ChangeRecord>): string;
