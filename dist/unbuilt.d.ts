import type { BehaviourReport, ReportBehaviour, ChangeRecord, SpecUnproven } from "./types.js";
export declare function unbuiltBehaviour(report: BehaviourReport, test: ChangeRecord): ReportBehaviour | undefined;
export declare function unbuiltStatements(report: BehaviourReport): SpecUnproven[];
export declare function unbuiltEvidence(behaviour: ReportBehaviour, outcomes: ReadonlyMap<string, string>): boolean;
