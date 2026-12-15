export declare const historyLimit = 1000;
type Snapshot = {
    sha: string;
    date: string;
    subject: string;
    text: string | undefined;
};
export declare function keyHistory(key: string, snapshots: Snapshot[], complete?: boolean): string[];
export declare function renderHistory(key: string, entries: string[], notes: string[]): string;
export {};
