import { declaredTestIds, followRetitles } from "./deterministic-reviewer.js";
import { proofVerifies } from "./fact-proof.js";
import { markdownText } from "./markdown.js";
import { declaredOutcome, assertionSupports } from "./outcome-polarity.js";
import { parseBehaviourDeclarations } from "./pr-body.js";
import type { BehaviourReport, CaptureArtifact } from "./types.js";

// Only the capture retains the approved IDs. Never infer a catalogue link
// from a model's wording or from a test title.
export function catalogueChecks(
  capture: CaptureArtifact,
  gate: BehaviourReport,
) {
  const follow = followRetitles(capture);

  const results = new Map(
    (gate.results?.readable ? gate.results.joined : [])
      .filter((r) => r.readByPolicy)
      .map((r) => [r.testId, r.outcome]),
  );

  const rows: string[] = [];
  const ids = new Set<string>();
  let unsupported = false;

  for (const claim of parseBehaviourDeclarations(capture.prBody)) {
    const linked = declaredTestIds(claim, capture.head.catalogue ?? [], follow);

    const tests = capture.head.tests.filter((t) => linked.has(t.id));

    if (tests.every((t) => t.kind === "script")) continue;

    const active = tests.filter((t) => proofVerifies([t], results) === "proof");
    const match = active.find((t) => assertionSupports(claim, t));
    const outcome = declaredOutcome(claim);

    if (
      !needsDetail(
        outcome,
        Boolean(match),
        active.length,
        tests.some((t) => Boolean(t.skipped)),
      )
    )
      continue;

    for (const t of tests) ids.add(t.id);
    const subject = markdownText(outcome, 200);

    if (!active.length) {
      unsupported = true;
      rows.push(
        `- **Catalogue wording:** ${subject} · No eligible test confirms this outcome.`,
      );
      continue;
    }

    const checks = (match ? [match] : active).flatMap((t) => t.expectations);

    const evidence =
      checks
        .slice(0, 6)
        .map((c) => markdownText(c, 160))
        .join(" · ") || "No readable assertion";

    if (!match) unsupported = true;
    rows.push(
      `- **Catalogue wording:** ${subject} · **${match ? "Matching assertion found" : "Outcome unconfirmed"}**\n  - Test checks: ${evidence}${checks.length > 6 ? " …" : ""}`,
    );
  }

  const unconfirmed = relatedTests(gate, ids);
  rows.push(...unconfirmed);

  return {
    ids,
    unsupported: unsupported || Boolean(unconfirmed.length),
    details: formatRows(rows),
  };
}

function relatedTests(gate: BehaviourReport, ids: ReadonlySet<string>) {
  const rows: string[] = [];

  for (const match of gate.behaviours) {
    if (!match.declaredInPr || match.mapping !== "complete") continue;

    if (
      match.testEvidence.some(
        (t) =>
          t.kind === "script" || ids.has(t.id) || assertionSupports(match, t),
      )
    )
      continue;

    if (!match.testEvidence.length) continue;

    const assertion = match.testEvidence
      .flatMap((t) => t.expectations)
      .slice(0, 6)
      .map((s) => markdownText(s, 160))
      .join(" · ");

    rows.push(
      `- **Related test:** ${markdownText(declaredOutcome(match), 200)} · **Outcome unconfirmed**\n  - Test checks: ${assertion || "No readable assertion"}`,
    );
  }

  return rows;
}

function formatRows(rows: string[]) {
  return rows.length ? "\n" + rows.join("\n") + "\n" : "";
}

function needsDetail(
  outcome: string,
  matched: boolean,
  active: number,
  skipped: boolean,
) {
  if (!active && !skipped) return false;

  return (
    !matched ||
    /\b(?:succeeds?|succeeded|successful|failed|fails?|failure|completed)\b/i.test(
      outcome,
    )
  );
}
