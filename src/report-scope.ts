import type { BehaviourReport } from "./types.js";

export function splitGaps(report: BehaviourReport) {
  const changedIds = new Set(
    report.testChanges.flatMap((test) => [test.testId, test.previousTestId]),
  );

  const reached = new Set(report.code?.behaviours.map((entry) => entry.key));
  const pr: BehaviourReport["gaps"] = [];
  const suite: BehaviourReport["gaps"] = [];

  for (const gap of report.gaps) {
    const behaviour = report.behaviours.find(
      (entry) => entry.key === gap.behaviourKey,
    );

    const unreadCount =
      gap.source === "capture" &&
      /^Capture could not read \d+ test entr/.test(gap.description);

    const belongs = unreadCount
      ? report.unparsed.some((entry) => entry.changed)
      : gap.source !== "inferred" ||
        !behaviour ||
        (behaviour.change === "added"
          ? behaviour.testEvidence.some((test) =>
              report.changeRecords.some((record) => record.path === test.path),
            )
          : behaviour.change !== "unchanged") ||
        behaviour.declaredInPr ||
        behaviour.testEvidence.some((test) => changedIds.has(test.id)) ||
        reached.has(behaviour.key);

    (belongs ? pr : suite).push(gap);
  }

  return { pr, suite };
}
