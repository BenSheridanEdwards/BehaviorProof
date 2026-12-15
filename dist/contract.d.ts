import type { CaptureArtifact, ChangeRecord, ContractDelta, TestFact, TestChange } from "./types.js";
export declare function compareChangedTestContract(base: TestFact, head: TestFact, codeChanged?: true, capture?: CaptureArtifact): ContractDelta;
export declare function isQuietVerdict(verdict: ContractDelta["verdict"]): boolean;
export declare function fewerCallsOf(changes: {
    before: number;
    after: number;
}[]): string;
export declare function compareTestContract(base: TestFact, head: TestFact, codeChanged?: true, capture?: CaptureArtifact): ContractDelta;
export declare function withRunResult<T extends Pick<ChangeRecord, "contract" | "results">>(record: T): T;
export declare function changeContract(change: TestChange, headTestsById: Map<string, TestFact>, baseTestsById: Map<string, TestFact>, capture?: CaptureArtifact): ContractDelta | undefined;
