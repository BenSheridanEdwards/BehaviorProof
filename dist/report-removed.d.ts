import type { ChangeRecord } from "./types.js";
export declare const tableSafeCode: (value: string) => string;
export declare function location(record: ChangeRecord): string;
export declare function provenance(record: ChangeRecord, extra?: string, ref?: string, linked?: boolean): string;
export declare function renderUnpinned(record: ChangeRecord, shown: Set<ChangeRecord>, baseRef?: string): string;
/**
 * A deleted test as the record reads it: once, or once per accepted entry
 * when it was in several, each with that entry's wording and proof (#678).
 * Each entry shows the test's source when the test's record does.
 */
export declare function perEntry(record: ChangeRecord, shown: Set<ChangeRecord>): ChangeRecord[];
export declare function renderProvedNothing(record: ChangeRecord, shown: Set<ChangeRecord>, baseRef?: string): string;
export declare function renderStillPinned(record: ChangeRecord, shown: Set<ChangeRecord>, baseRef?: string): string;
