import type {
  BehaviourReport,
  CaptureArtifact,
  CatalogueEntry,
  ReportBehaviour,
} from "./types.js";

// The regenerated catalogue a report proposes (.agents/ARCHITECTURE.md, "The
// regenerated catalogue"). Policy decides the behaviours; this module only
// writes them as catalogue entries.

// The behaviour a regenerated catalogue entry is written from: the gate
// behaviour, or the shown one that words exactly its tests
// (.agents/ARCHITECTURE.md, "The regenerated catalogue"). A behaviour that
// took a catalogue entry's identity, at either ref, carries that entry's
// wording, not the agent's, so it never lends it. A gate behaviour keeps its
// own wording when it is declared (the author's words), shown under its own
// key, or one of two holding the same tests (two declarations of one test),
// so no two entries share a key.
export function entryWording(
  behaviour: ReportBehaviour,
  gate: readonly ReportBehaviour[],
  shown: readonly ReportBehaviour[],
  catalogued: ReadonlySet<string>,
): ReportBehaviour {
  const ids = new Set(behaviour.testEvidence.map((fact) => fact.id));

  const holdsExactly = (other: ReportBehaviour) =>
    other.testEvidence.length === ids.size &&
    other.testEvidence.every((fact) => ids.has(fact.id));

  if (
    catalogued.has(behaviour.key) ||
    behaviour.declaredInPr ||
    shown.some((other) => other.key === behaviour.key) ||
    gate.some((other) => other !== behaviour && holdsExactly(other))
  )
    return behaviour;

  return (
    shown.find(
      (other) =>
        other.mapping === "complete" &&
        other.change !== "removed" &&
        !catalogued.has(other.key) &&
        holdsExactly(other),
    ) ?? behaviour
  );
}

/**
 * The proposed catalogue: every completely proved behaviour, plus an accepted
 * one that is only not proven yet, so accepting a report written before
 * results arrived never drops it (.agents/ARCHITECTURE.md, "Not proven yet"),
 * or whose proof only its test results took away, so one red run never drops
 * it either ("Results that exist"). Its entries and test IDs come from the
 * gate's behaviours; a new entry takes a shown behaviour's wording when that
 * behaviour holds exactly its tests ("The regenerated catalogue").
 */
export function proposedCatalogue(
  report: BehaviourReport,
  capture: CaptureArtifact,
  gate: readonly ReportBehaviour[] = report.behaviours,
): CatalogueEntry[] {
  const accepted = new Set(
    (capture.head.catalogue ?? []).map((entry) => entry.key),
  );

  const catalogued = new Set([
    ...accepted,
    ...(capture.base.catalogue ?? []).map((entry) => entry.key),
  ]);

  return gate.flatMap((behaviour) => {
    if (
      behaviour.change === "removed" ||
      !(
        behaviour.mapping === "complete" ||
        ((behaviour.mapping === "not-proven-yet" ||
          behaviour.resultsTookProof === true) &&
          accepted.has(behaviour.key))
      )
    )
      return [];

    const worded = entryWording(behaviour, gate, report.behaviours, catalogued);

    return [
      {
        key: worded.key,
        feature: worded.feature,
        given: worded.given,
        when: worded.when,
        then: worded.then,
        testIds: behaviour.testEvidence.map((test) => test.id),
      },
    ];
  });
}
