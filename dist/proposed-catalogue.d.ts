import type { BehaviourReport, CaptureArtifact, CatalogueEntry, ReportBehaviour } from "./types.js";
export declare function entryWording(behaviour: ReportBehaviour, gate: readonly ReportBehaviour[], shown: readonly ReportBehaviour[], catalogued: ReadonlySet<string>): ReportBehaviour;
/**
 * The proposed catalogue: every completely proved behaviour, plus an accepted
 * one that is only not proven yet, so accepting a report written before
 * results arrived never drops it (.agents/ARCHITECTURE.md, "Not proven yet"),
 * or whose proof only its test results took away, so one red run never drops
 * it either ("Results that exist"). Its entries and test IDs come from the
 * gate's behaviours; a new entry takes a shown behaviour's wording when that
 * behaviour holds exactly its tests ("The regenerated catalogue").
 */
export declare function proposedCatalogue(report: BehaviourReport, capture: CaptureArtifact, gate?: readonly ReportBehaviour[]): CatalogueEntry[];
