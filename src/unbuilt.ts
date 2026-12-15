import type {
  BehaviourReport,
  ReportBehaviour,
  ChangeRecord,
  SpecUnproven,
} from "./types.js";

export function unbuiltBehaviour(report: BehaviourReport, test: ChangeRecord) {
  if (test.results !== "unbuilt" || test.status === "deleted") return undefined;

  return report.behaviours.find((entry) =>
    entry.testEvidence.some(
      (fact) => fact.path === test.path && fact.title === test.title,
    ),
  );
}

// Results state intent without proof. Only scenarios this PR touches join
// the stated section; accepted untouched scenarios keep the lost-proof rule.
export function unbuiltStatements(report: BehaviourReport): SpecUnproven[] {
  const entries = new Map<string, SpecUnproven>();

  for (const record of report.changeRecords) {
    const behaviour = unbuiltBehaviour(report, record);

    if (!behaviour) continue;
    entries.set(behaviour.key, {
      key: behaviour.key,
      feature: behaviour.feature,
      statement: behaviour.statement,
      reason:
        "A scenario step is undefined or pending. Test results are from this pull request's own CI run.",
      path: record.path,
      line: record.line ?? 1,
    });
  }

  return [...entries.values()];
}

export function unbuiltEvidence(
  behaviour: ReportBehaviour,
  outcomes: ReadonlyMap<string, string>,
): boolean {
  return (
    behaviour.testEvidence.length > 0 &&
    behaviour.testEvidence.every(
      (fact) => fact.needsResults && outcomes.get(fact.id) === "unbuilt",
    )
  );
}
