import { byCodeUnit } from "./english.js";
import { count } from "./english.js";
import { actsAndAsserts } from "./fact-proof.js";
import type {
  CaptureArtifact,
  ChangeRecord,
  ContractDelta,
  ContractDiff,
  Refusal,
  TestFact,
  TestChange,
  UnparsedTest,
} from "./types.js";

export function compareChangedTestContract(
  base: TestFact,
  head: TestFact,
  codeChanged?: true,
  capture?: CaptureArtifact,
): ContractDelta {
  const contract = compareTestContract(base, head, codeChanged, capture);

  return codeChanged && isQuietVerdict(contract.verdict)
    ? {
        ...contract,
        verdict: "code-changed",
        summary:
          "Code changed that capture does not read, so preservation is not proven.",
      }
    : contract;
}

function diff(before: string[], after: string[]): ContractDiff {
  const beforeSet = new Set(before);
  const afterSet = new Set(after);

  return {
    added: after.filter((item) => !beforeSet.has(item)),
    removed: before.filter((item) => !afterSet.has(item)),
  };
}

// The two verdicts that move no captured proof: the title changed over an
// identical body, or nothing the capture reads changed and at least one side
// asserts a readable outcome. The record gives them a quiet label, and policy
// relaxes exactly one hard-failure reason for them. Neither proves
// that behaviour was preserved.
export function isQuietVerdict(verdict: ContractDelta["verdict"]): boolean {
  return verdict === "retitled" || verdict === "kept";
}

function changed(delta: ContractDiff): boolean {
  return delta.added.length > 0 || delta.removed.length > 0;
}

function readsNoOutcome(fact: TestFact): boolean {
  return (
    !fact.expectations.length &&
    !fact.assertions.length &&
    !fact.unphrasedOutcomes?.length
  );
}

function capped(source: string): boolean {
  return /\n(?:\/\/|#) … \d+ more lines$/.test(source);
}

function losesAssertion(base: TestFact, head: TestFact): boolean {
  return base.assertions.some((name, index) => {
    const headIndex = head.assertions.indexOf(name);
    const before = base.assertionCounts?.[index] ?? 1;
    const after = headIndex < 0 ? 0 : (head.assertionCounts?.[headIndex] ?? 1);

    return before > after;
  });
}

function countsPlaywrightChecks(fact: TestFact): boolean {
  // Scripts carry kind, and native adapters and Cucumber need results.
  // Only the Playwright reader supplies ordinary JavaScript/TypeScript facts.
  return (
    !fact.kind &&
    !fact.needsResults &&
    /\.[cm]?[jt]sx?$/i.test(fact.path) &&
    !fact.skipped &&
    !fact.skipUnknown &&
    actsAndAsserts(fact)
  );
}

function hasCutChecks(fact: TestFact): boolean {
  const wasCut = (text: string) =>
    /…(?:and \d+ more \(sha256 [a-f0-9]{12}\)| \[cut[^\]]*, sha256 [a-f0-9]{12}\])/.test(
      text,
    );

  return (
    fact.assertions.some(wasCut) ||
    fact.expectations.some(wasCut) ||
    (fact.unphrasedOutcomes?.some(wasCut) ?? false)
  );
}

function coversTest(entry: UnparsedTest, fact: TestFact): boolean {
  if (entry.path !== fact.path) return false;

  if (entry.scope?.kind === "tests")
    return entry.scope.testIds.includes(fact.id);

  if (entry.scope?.kind === "class")
    return (
      entry.scope.testIds?.includes(fact.id) ??
      entry.scope.name === fact.testClass
    );

  return true;
}

function assertionEvidenceIncomplete(
  capture: CaptureArtifact,
  base: TestFact,
  head: TestFact,
): boolean {
  // The aggregate bounds cannot identify which proof dropped out.
  return (
    (capture.base.unparsed?.some((entry) => coversTest(entry, base)) ??
      false) ||
    (capture.head.unparsed?.some((entry) => coversTest(entry, head)) ??
      false) ||
    (capture.overCaps?.some(({ list }) =>
      /^(?:base|head)(?:Tests|TestFiles|Unparsed|HelperModules)$/.test(list),
    ) ??
      false) ||
    (capture.refused?.some((refusal) => refusalCovers(refusal, base, head)) ??
      false)
  );
}

// An unread test file matters only when it is the compared test's own file
// at that revision, or when more than one went unread and only the first is
// named. Which tests use an unread helper module is unknown, so one always
// counts.
function refusalCovers(
  refusal: Refusal,
  base: TestFact,
  head: TestFact,
): boolean {
  if (refusal.file === "module") return true;

  if (refusal.file !== "test") return false;

  return (
    refusal.files !== undefined ||
    refusal.path === (refusal.ref === "base" ? base : head).path
  );
}

function writtenAssertionLoss(
  verdict: ContractDelta["verdict"],
  base: TestFact,
  head: TestFact,
) {
  if (
    (verdict !== "kept" && verdict !== "widened") ||
    !countsPlaywrightChecks(base) ||
    !countsPlaywrightChecks(head) ||
    hasCutChecks(base) ||
    hasCutChecks(head)
  )
    return [];

  // Every count that moved, so a record of a loss beside a gain shows both.
  // Under a widened verdict the matcher names can differ, and a matcher
  // missing from one revision has no written calls there.
  const written = (fact: TestFact, name: string) => {
    const index = fact.assertions.indexOf(name);

    return index < 0 ? 0 : (fact.assertionCounts?.[index] ?? 1);
  };

  const names = [
    ...base.assertions,
    ...head.assertions.filter((name) => !base.assertions.includes(name)),
  ];

  const changes = names.flatMap((name) => {
    const before = written(base, name);
    const after = written(head, name);

    return before === after ? [] : [{ name, before, after }];
  });

  const loss = changes.find(({ before, after }) => before > after);
  const gain = changes.find(({ before, after }) => after > before);

  // The record shows only the first few, so the first loss and the first gain
  // lead and stay visible; the rest keep base order.
  return loss
    ? [
        loss,
        ...(gain ? [gain] : []),
        ...changes.filter((change) => change !== loss && change !== gain),
      ]
    : [];
}

// The wording the contract summary and the record share for a falling count.
export function fewerCallsOf(
  changes: { before: number; after: number }[],
): string {
  const losses = changes.filter(({ before, after }) => after < before).length;

  return `fewer written calls of ${losses === 1 ? "one assertion" : `${losses} assertions`}`;
}

function matcherNames(assertions: ContractDiff): string {
  return [
    ...assertions.removed.map((name) => `−${name}`),
    ...assertions.added.map((name) => `+${name}`),
  ].join(", ");
}

function matcherDelta(
  assertions: ContractDiff,
  scope: string,
  base: TestFact,
  head: TestFact,
): Pick<ContractDelta, "verdict" | "summary"> {
  const names = matcherNames(assertions);

  const widened =
    !base.unphrasedOutcomes &&
    !head.unphrasedOutcomes &&
    !losesAssertion(base, head);

  return {
    verdict: widened ? "widened" : "changed",
    summary: widened
      ? `The test now proves more ${scope}: assertions added (${names}), but capture cannot describe their outcomes in plain English.`
      : `The assertions changed ${scope} (${names}) but none of them can be described in plain English.`,
  };
}

type ScriptCheck = NonNullable<TestFact["outcomeChecks"]>[number];

function checkKey(check: ScriptCheck): string {
  return JSON.stringify([check.name, check.condition]);
}

// Each distinct check that can prove something, keyed by name and
// condition, with how many times the script writes it.
function tallyChecks(fact: TestFact) {
  const tally = new Map<string, { check: ScriptCheck; count: number }>();

  for (const check of fact.outcomeChecks ?? []) {
    if (check.notOutcome) continue;
    const key = checkKey(check);
    const entry = tally.get(key);

    if (entry) entry.count += 1;
    else tally.set(key, { check, count: 1 });
  }

  return tally;
}

// Checks that are not outcomes (ADR 0019: literal, environment, platform or
// timeout conditions) and appear only at this revision. They are never proof.
function newNonOutcomes(fact: TestFact, other: TestFact): ScriptCheck[] {
  const others = new Set((other.outcomeChecks ?? []).map(checkKey));
  const seen = new Set<string>();

  return (fact.outcomeChecks ?? []).filter((check) => {
    const key = checkKey(check);

    if (!check.notOutcome || others.has(key) || seen.has(key)) return false;
    seen.add(key);

    return true;
  });
}

// Pairs each check with the first candidate under the same label. Returns
// the pairs whose condition moved, and the checks no candidate matched.
// Paired candidates are used up.
function pairByLabel(checks: ScriptCheck[], candidates: ScriptCheck[]) {
  const changes: { name: string; before: string; after: string }[] = [];
  const unmatched: ScriptCheck[] = [];

  for (const check of checks) {
    const index = candidates.findIndex(
      (other) =>
        (other.failureMessage ?? other.name) ===
        (check.failureMessage ?? check.name),
    );

    if (index < 0) {
      unmatched.push(check);
      continue;
    }

    const replacement = candidates.splice(index, 1)[0]!;

    if (check.condition !== replacement.condition)
      changes.push({
        name: check.name,
        before: check.condition,
        after: replacement.condition,
      });
  }

  return { changes, unmatched };
}

function repeated(check: ScriptCheck, times: number): ScriptCheck[] {
  return Array.from({ length: Math.max(0, times) }, () => check);
}

// Counts compare only when both revisions prove something that runs and the
// list holds every check: the overflow entry hides how many checks it folds.
function countsScriptChecks(fact: TestFact): boolean {
  return (
    fact.kind === "script" &&
    !fact.skipped &&
    actsAndAsserts(fact) &&
    !fact.outcomeChecks?.some(({ name }) => name === "…")
  );
}

// A script check is compared as a multiset keyed by name and condition
// (#606). A check written more or fewer times is a count change, which the
// verdict reads as widened or narrowed. A check whose condition moved under
// the same label is a replacement.
function scriptCheckDelta(
  base: TestFact,
  head: TestFact,
  outcomesChanged: boolean,
  evidenceComplete: boolean,
) {
  const before = tallyChecks(base);
  const after = tallyChecks(head);

  const keys = [...new Set([...before.keys(), ...after.keys()])].sort(
    byCodeUnit,
  );

  const lost: ScriptCheck[] = [];
  const gained: ScriptCheck[] = [];
  const counts: { name: string; before: number; after: number }[] = [];

  for (const key of keys) {
    const was = before.get(key);
    const now = after.get(key);
    const check = (was ?? now)!.check;

    lost.push(...repeated(check, (was?.count ?? 0) - (now?.count ?? 0)));
    gained.push(...repeated(check, (now?.count ?? 0) - (was?.count ?? 0)));

    if (was && now && was.count !== now.count)
      counts.push({
        name: check.condition,
        before: was.count,
        after: now.count,
      });
  }

  const real = pairByLabel(lost, gained);

  // A real check that is gone and replaced by a non-outcome under its name,
  // such as `s === 403` becoming `true`, is a visible condition change. A
  // non-outcome is never the check that was replaced, so a changed literal
  // cannot read as replaced by another copy of a real check (#606).
  const hollowed = pairByLabel(
    real.unmatched.filter((check) => !after.has(checkKey(check))),
    newNonOutcomes(head, base),
  );

  const changes = [...real.changes, ...hollowed.changes];

  const setChanged = keys.some((key) => !before.has(key) || !after.has(key));

  const countOnly =
    !setChanged &&
    counts.length > 0 &&
    evidenceComplete &&
    countsScriptChecks(base) &&
    countsScriptChecks(head);

  const changed = setChanged || (counts.length > 0 && !countOnly);

  return {
    changes,
    changed,
    replaced: changes.length > 0 || (changed && !outcomesChanged),
    counts: countOnly ? counts : [],
  };
}

// A written count of a matcher the script checks are not written with, such
// as a visibility wait, that moved against the script check counts. The
// record shows it so a trade reads as a change, not a pure loss or gain.
function opposingMatcherCounts(
  base: TestFact,
  head: TestFact,
  checks: { before: number; after: number }[],
) {
  const lost = checks.some(({ before, after }) => before > after);
  const gained = checks.some(({ before, after }) => after > before);

  const checkMethods = new Set(
    [...(base.outcomeChecks ?? []), ...(head.outcomeChecks ?? [])].flatMap(
      ({ condition }) => /^assert\.(\w+)\(/.exec(condition)?.[1] ?? [],
    ),
  );

  return base.assertions.flatMap((name, index) => {
    const headIndex = head.assertions.indexOf(name);

    if (headIndex < 0 || checkMethods.has(name)) return [];
    const before = base.assertionCounts?.[index] ?? 1;
    const after = head.assertionCounts?.[headIndex] ?? 1;

    return (lost && after > before) || (gained && before > after)
      ? [{ name, before, after }]
      : [];
  });
}

// When only how many times the script writes a check moved, the captured
// verdict is kept or journey-changed. The counts then decide it: a loss
// narrows, a gain widens, and both change the contract (#606). P8 rules are
// as for Playwright counts.
function countScriptChecks(
  contract: ContractDelta,
  base: TestFact,
  head: TestFact,
  complete: boolean,
): ContractDelta {
  const checks = scriptCheckDelta(base, head, false, complete).counts;

  if (
    !checks.length ||
    (contract.verdict !== "kept" && contract.verdict !== "journey-changed")
  )
    return contract;

  delete contract.helperChanged;

  const scope = contract.titleChanged
    ? "under a new title"
    : "under the same title";

  const counted = scriptCountDelta(base, head, checks, scope);

  return {
    ...contract,
    ...counted,
    breaksContract: !contract.titleChanged && counted.verdict !== "widened",
  };
}

function scriptCountDelta(
  base: TestFact,
  head: TestFact,
  checks: { name: string; before: number; after: number }[],
  scope: string,
): Pick<ContractDelta, "verdict" | "summary" | "assertionCountChanges"> {
  const changes = [...checks, ...opposingMatcherCounts(base, head, checks)];
  const loss = changes.find(({ before, after }) => before > after);
  const gain = changes.find(({ before, after }) => after > before);

  // The record shows only the first few, so the first loss and the first
  // gain lead and stay visible, as for Playwright counts.
  const assertionCountChanges = [
    ...(loss ? [loss] : []),
    ...(gain ? [gain] : []),
    ...changes.filter((change) => change !== loss && change !== gain),
  ];

  if (loss && gain)
    return {
      verdict: "changed",
      summary: `The script has fewer written calls of one check and more of another ${scope}.`,
      assertionCountChanges,
    };

  return loss
    ? {
        verdict: "narrowed",
        summary: `The script has fewer written calls of a check ${scope}.`,
        assertionCountChanges,
      }
    : {
        verdict: "widened",
        summary: `The script has more written calls of a check ${scope}.`,
        assertionCountChanges,
      };
}

function onlyHelperChanged(base: TestFact, head: TestFact, sameBody: boolean) {
  return (
    !sameBody &&
    base.source !== undefined &&
    base.source === head.source &&
    !capped(base.source)
  );
}

function formattingOnly(base: TestFact, head: TestFact): boolean {
  return (
    base.path.endsWith(".py") &&
    Boolean(base.sourceHash) &&
    base.sourceHash === head.sourceHash &&
    base.source !== head.source
  );
}

function keptSummary(
  base: TestFact,
  head: TestFact,
  helperChanged: boolean,
): string {
  if (formattingOnly(base, head))
    return "This is a formatting-only change. Captured steps and asserted outcomes are identical.";

  return helperChanged
    ? "Captured steps and asserted outcomes are unchanged; only a helper this test calls in its own file changed, in code the capture does not read, so preservation is not proven."
    : "Captured steps and asserted outcomes are unchanged; only code the capture does not describe changed, so preservation is not proven.";
}

type RunVerdict = Pick<ContractDelta, "verdict" | "summary"> & {
  // Spread as they are into the contract delta.
  flags: Pick<ContractDelta, "running" | "notRunning" | "mayNotRun">;
};

// The verdict when the test does not run at one revision or at both. A test
// that does not run proves nothing, whatever its code says.
function runVerdict(
  base: TestFact,
  head: TestFact,
  checksChanged: boolean,
  scope: string,
): RunVerdict | undefined {
  // No other verdict would show a test that stops running: adding
  // test.skip() changes no captured step or outcome, so it would otherwise
  // read as "kept". A test whose skip state is unknown may not run, so it
  // counts as stopped here, as it does for proof.
  const baseOff = base.skipped ?? base.skipUnknown;
  const headOff = head.skipped ?? head.skipUnknown;

  if (!baseOff && headOff)
    return {
      flags: { running: "stopped" },
      verdict: "narrowed",
      summary: head.skipped
        ? `The test no longer runs (${head.skipped}), so it proves nothing ${scope}.`
        : `The test may no longer run (${headOff}), so it does not count as proof ${scope}.`,
    };

  if (baseOff && !headOff)
    return {
      flags: { running: "started" },
      verdict: "widened",
      summary: `The test ${base.skipped ? "runs again" : "now runs"} ${scope}; it was ${baseOff}.`,
    };

  // A test that runs at neither revision proves nothing at either, so its
  // changed checks neither add nor remove proof. When capture cannot tell
  // whether it runs at one of them, it may not run, so the same holds.
  if (!baseOff || !headOff || !checksChanged) return undefined;

  return base.skipped && head.skipped
    ? {
        flags: { notRunning: true },
        verdict: "changed",
        summary: `The test still does not run (${head.skipped}), so its changed checks prove nothing ${scope}.`,
      }
    : {
        flags: { notRunning: true, mayNotRun: true },
        verdict: "changed",
        summary: `The test may not run (${headOff}), so its changed checks prove nothing ${scope}.`,
      };
}

// The before/after logic check for one modified test. It compares what the
// test does (steps) and what it proves (asserted outcomes) at base and head.
// It can prove that a contract changed; it can never prove that behaviour was
// preserved, because the capture reads a fixed Playwright vocabulary.
function compareCapturedContract(
  base: TestFact,
  head: TestFact,
  complete = true,
): ContractDelta {
  const titleChanged = base.title !== head.title;
  const steps = diff(base.steps, head.steps);
  const stepHelpers: Record<string, string> = {};

  for (const [phrases, fact] of [
    [steps.removed, base],
    [steps.added, head],
  ] as const) {
    for (const phrase of phrases) {
      const helper =
        fact.stepHelpers && Object.hasOwn(fact.stepHelpers, phrase)
          ? fact.stepHelpers[phrase]
          : undefined;

      if (helper) stepHelpers[phrase] = helper;
    }
  }

  const sameSteps =
    base.steps.length === head.steps.length &&
    base.steps.every((step, index) => step === head.steps[index]);

  const baseCounts = new Map(
    base.steps.map((step, index) => [step, base.stepCounts?.[index] ?? 1]),
  );

  const stepCountChanges = head.steps.flatMap((step, index) => {
    const before = baseCounts.get(step);
    const after = head.stepCounts?.[index] ?? 1;

    return before !== undefined && before !== after
      ? [{ step, before, after }]
      : [];
  });

  const expectations = diff(base.expectations, head.expectations);

  // An outcome capture cannot phrase is still an asserted outcome.
  const outcomes = diff(
    [...base.expectations, ...(base.unphrasedOutcomes ?? [])],
    [...head.expectations, ...(head.unphrasedOutcomes ?? [])],
  );

  const assertions = diff(base.assertions, head.assertions);
  const checks = scriptCheckDelta(base, head, changed(outcomes), complete);

  const sameBody =
    Boolean(base.sourceHash) && base.sourceHash === head.sourceHash;

  const helperChanged = onlyHelperChanged(base, head, sameBody);

  const outcomesUnreadable =
    !sameBody && readsNoOutcome(base) && readsNoOutcome(head);

  const outcomesChanged =
    changed(outcomes) || changed(assertions) || checks.changed;

  const nameChanges = matcherNames(assertions);
  const scope = titleChanged ? "under a new title" : "under the same title";
  const run = runVerdict(base, head, outcomesChanged || checks.replaced, scope);

  const { running, notRunning }: RunVerdict["flags"] = run?.flags ?? {};

  // Older capture phrased an unphrased outcome, and the phrase could equal a
  // sibling's, so it saw only the matcher names move and read changed.
  // Beside such an outcome, a matcher name change cannot widen.
  const namesMoved =
    Boolean(base.unphrasedOutcomes || head.unphrasedOutcomes) &&
    changed(assertions);

  let verdict: ContractDelta["verdict"];
  let summary: string;

  if (run) {
    ({ verdict, summary } = run);
  } else if (checks.replaced) {
    verdict = "changed";
    summary = `The script checks changed ${scope}; their conditions, expected values or assertion methods changed.`;
  } else if (titleChanged && sameBody) {
    verdict = "retitled";
    summary = `Same proof under a new name: "${base.title}" is now "${head.title}".`;
  } else if (
    !outcomesChanged &&
    sameSteps &&
    !stepCountChanges.length &&
    outcomesUnreadable
  ) {
    // The north star requires unknown proof to stay visible.
    verdict = "changed";
    summary = `Neither version asserts an outcome capture can read, so whether the test still proves the same thing cannot be checked ${scope}.`;
  } else if (!outcomesChanged && sameSteps && !stepCountChanges.length) {
    verdict = "kept";
    summary = keptSummary(base, head, helperChanged);
  } else if (!outcomesChanged) {
    verdict = "journey-changed";

    const stepChanges = [
      ...(changed(steps)
        ? [
            `${count(steps.added.length, "step")} added, ${steps.removed.length} removed`,
          ]
        : !sameSteps
          ? ["same steps written in a different order"]
          : []),
      ...stepCountChanges.map(
        ({ step, before, after }) =>
          `${step}: written ${count(before, "time")}, now ${after}`,
      ),
    ];

    summary = `The journey changed (${stepChanges.join("; ")}) but the asserted outcomes are the same.`;
  } else if (outcomes.removed.length && !outcomes.added.length) {
    verdict = "narrowed";
    summary = `The test now proves less ${scope}: ${count(outcomes.removed.length, "asserted outcome")} no longer asserted.`;
  } else if (outcomes.added.length && !outcomes.removed.length && !namesMoved) {
    verdict = "widened";
    summary = `The test now proves more ${scope}: ${count(outcomes.added.length, "asserted outcome")} added.`;
  } else if (outcomes.added.length && !outcomes.removed.length) {
    // The added outcome may replace an outcome capture cannot phrase.
    verdict = "changed";
    summary = `The test proves something different ${scope}: ${count(outcomes.added.length, "asserted outcome")} added, and its assertions changed (${nameChanges}) beside an outcome capture cannot phrase.`;
  } else if (changed(outcomes)) {
    verdict = "changed";
    summary = `The test proves something different ${scope}: ${count(outcomes.added.length, "asserted outcome")} added, ${outcomes.removed.length} removed.`;
  } else {
    // Only undescribable matchers changed (for example a custom matcher).
    ({ verdict, summary } = matcherDelta(assertions, scope, base, head));
  }

  const unreadableFlag = verdict === "changed" && outcomesUnreadable;

  return {
    verdict,
    ...run?.flags,
    ...(unreadableFlag ? { outcomesUnreadable: true as const } : {}),
    ...(verdict === "kept" && helperChanged
      ? { helperChanged: true as const }
      : {}),
    titleChanged,
    previousTitle: base.title,
    title: head.title,
    steps,
    ...(stepCountChanges.length ? { stepCountChanges } : {}),
    ...(Object.keys(stepHelpers).length ? { stepHelpers } : {}),
    expectations,
    assertions,
    ...(checks.changes.length ? { checkChanges: checks.changes } : {}),
    breaksContract:
      !titleChanged &&
      running !== "started" &&
      !unreadableFlag &&
      !notRunning &&
      (verdict === "narrowed" || verdict === "changed"),
    summary,
  };
}

export function compareTestContract(
  base: TestFact,
  head: TestFact,
  codeChanged?: true,
  capture?: CaptureArtifact,
): ContractDelta {
  const incomplete = Boolean(
    capture && assertionEvidenceIncomplete(capture, base, head),
  );

  const contract = countScriptChecks(
    compareCapturedContract(base, head, !incomplete),
    base,
    head,
    !incomplete,
  );

  // Main gives a script code edit precedence over a quiet captured verdict.
  // Keep that captured verdict for the rationale, without narrowing it.
  return codeChanged || incomplete
    ? contract
    : narrowOnWrittenLoss(contract, base, head);
}

function narrowOnWrittenLoss(
  contract: ContractDelta,
  base: TestFact,
  head: TestFact,
): ContractDelta {
  const assertionCountChanges = writtenAssertionLoss(
    contract.verdict,
    base,
    head,
  );

  if (!assertionCountChanges.length) return contract;

  // A new outcome still widens the proof, and P8 holds. The record shows
  // the falling count so the gain cannot hide it. Telling a dropped call
  // from a swapped matcher needs a per-call comparison (#626).
  if (contract.verdict === "widened")
    return {
      ...contract,
      assertionCountChanges,
      summary: `${contract.summary.replace(/\.$/, "")}, but it has ${fewerCallsOf(assertionCountChanges)}.`,
    };

  delete contract.helperChanged;

  const scope = contract.titleChanged
    ? "under a new title"
    : "under the same title";

  // A loss beside more calls of another assertion is a change: the gain
  // cannot hide the loss.
  const gained = assertionCountChanges.some(
    ({ before, after }) => after > before,
  );

  return {
    ...contract,
    verdict: gained ? "changed" : "narrowed",
    breaksContract: !contract.titleChanged,
    assertionCountChanges,
    summary: gained
      ? `The test has fewer written calls of one assertion and more of another ${scope}.`
      : `The test has fewer written assertion calls ${scope}.`,
  };
}

// A verdict that says the test proves more, less or something different.
// A test that stopped running keeps its own verdict.
function claimsProofChange(contract: ContractDelta): boolean {
  return (
    (contract.verdict === "widened" ||
      contract.verdict === "narrowed" ||
      contract.verdict === "changed") &&
    !contract.notRunning &&
    !contract.outcomesUnreadable &&
    contract.running !== "stopped"
  );
}

// A test whose results for the head commit say it did not run proves
// nothing there, so a verdict that claims more, less or different proof
// becomes changed. Policy applies it when it joins the results, so the
// record and report.json agree. A broken contract still breaks P8.
export function withRunResult<
  T extends Pick<ChangeRecord, "contract" | "results">,
>(record: T): T {
  const { contract } = record;

  if (
    !contract ||
    record.results !== "did-not-run" ||
    !claimsProofChange(contract)
  )
    return record;

  const scope = contract.titleChanged
    ? "under a new title"
    : "under the same title";

  return {
    ...record,
    contract: {
      ...contract,
      verdict: "changed",
      didNotRun: true,
      summary: `The test did not run, so its changed checks prove nothing ${scope}.`,
    },
  };
}

// The deterministic contract check for one changed test, when capture read
// both its base and head versions. Policy and the change records read the
// same verdict, so the gate and the record cannot disagree about it.
export function changeContract(
  change: TestChange,
  headTestsById: Map<string, TestFact>,
  baseTestsById: Map<string, TestFact>,
  capture?: CaptureArtifact,
): ContractDelta | undefined {
  if (change.status !== "modified" && change.status !== "renamed")
    return undefined;
  const headFact = change.testId ? headTestsById.get(change.testId) : undefined;
  const baseId = change.previousTestId ?? change.testId;
  const baseFact = baseId ? baseTestsById.get(baseId) : undefined;

  if (!baseFact || !headFact) return undefined;

  const contract = compareChangedTestContract(
    baseFact,
    headFact,
    change.scriptCodeChanged,
    capture,
  );

  return change.status === "renamed" &&
    change.fileMovedOnly &&
    contract.verdict === "kept"
    ? { ...contract, summary: "The file moved; the test did not change." }
    : contract;
}
