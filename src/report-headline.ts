import { isQuietVerdict } from "./contract.js";
import { entryFact } from "./fact-proof.js";
import { entryProof } from "./policy.js";
import { proofMayBeUnread } from "./unread-evidence.js";
import type {
  BehaviourReport,
  ChangeRecord,
  ContractDelta,
  TestFact,
} from "./types.js";

// A renamed or tidied change moved no captured proof.
export function quietRecord(record: ChangeRecord): boolean {
  return Boolean(record.contract && isQuietVerdict(record.contract.verdict));
}

const NO_CHANGE_FOUND = "The E2E evidence shows no behaviour change";
const UNCERTAIN = "Behaviour change is not established";

// A test that started or stopped running with the same asserted outcomes
// shows no product change. An added or removed step alone is a journey
// change, as the contract comparator reads it on a test that kept running.
function onlyRunningChanged(contract: ContractDelta): boolean {
  const diffs = [contract.expectations, contract.assertions];

  return (
    contract.running !== undefined &&
    diffs.every((diff) => !diff.added.length && !diff.removed.length) &&
    !contract.checkChanges?.length
  );
}

// A changed test whose own proof shows a changed outcome. A removed test
// shows one with no proof to judge.
function provesChangedOutcome(
  report: BehaviourReport,
  record: ChangeRecord,
): boolean {
  if (record.removedBehaviour) return true;
  const contract = record.contract;

  return Boolean(
    contract &&
      (contract.verdict === "changed" ||
        contract.verdict === "narrowed" ||
        contract.verdict === "widened") &&
      !contract.outcomesUnreadable &&
      !onlyRunningChanged(contract) &&
      entryProof(report, record) === "proof",
  );
}

function showsChangedOutcome(report: BehaviourReport): boolean {
  return report.changeRecords.some((record) =>
    provesChangedOutcome(report, record),
  );
}

// A changed file capture skipped (`ignoredFileCount`) is evidence nobody
// read, so it rules out agreement with "none", as in the short record.
function hasChangedEvidence(report: BehaviourReport): boolean {
  return Boolean(
    report.ignoredFileCount ||
      report.testChanges.length ||
      report.changeRecords.length ||
      report.testScopeChanged ||
      report.scriptsLeftRecord?.length ||
      report.catalogueEvidence?.changed ||
      report.code?.changes.some(
        (change) => !report.code?.commentOnly?.includes(change.path),
      ),
  );
}

function incompleteReason(report: BehaviourReport): string | undefined {
  if (report.declarationProof?.descriptionUnread)
    return "BehaviorProof could not read the PR description";

  if (report.captureIncomplete || report.changedEvidenceUnread)
    return "BehaviorProof could not read all the evidence";

  return undefined;
}

// With the description, or tests that may hold the proof, unread, no count
// can say how many have it.
function provenCount(report: BehaviourReport) {
  const proof = report.declarationProof;

  if (!proof?.declared || proofMayBeUnread(report)) return undefined;

  const { proven, declared } = proof;

  return {
    proven,
    declared,
    tally: `E2E tests prove ${proven} of ${declared} declared ${declared === 1 ? "behaviour" : "behaviours"}`,
  };
}

function unreadSuffix(
  proof: NonNullable<BehaviourReport["declarationProof"]>,
): string {
  return proof.unread
    ? ", and the PR body has text BehaviorProof could not read as Given/When/Then"
    : "";
}

// The opening line, and the proof it claims: a changed outcome its tests
// prove ("Behaviour changed"), and how many declared behaviours it counts as
// proven.
type Opening = { text: string; changeProven: boolean; provenCount: number };

function openingOf(report: BehaviourReport): Opening | undefined {
  const proof = report.declarationProof;

  if (!proof) return undefined;

  const reason = incompleteReason(report);
  const counted = provenCount(report);
  const tally = counted?.tally;

  let opening = UNCERTAIN;
  let changeProven = false;

  if (reason) {
    opening += `: ${reason}`;

    if (tally) opening += `, and ${tally}`;
  } else if (showsChangedOutcome(report)) {
    opening = "Behaviour changed";
    changeProven = true;

    if (tally) opening += `: ${tally}`;
    // With no description given, nothing could declare a change.
    else if (!proof.unread && !proof.noDescription)
      opening += ": No behaviour changes are declared";
  } else if (proof.none && !hasChangedEvidence(report)) {
    return {
      text: `${NO_CHANGE_FOUND}, which agrees with the PR’s declaration of none`,
      changeProven: false,
      provenCount: 0,
    };
  } else if (counted) {
    opening = counted.proven
      ? `E2E tests prove ${counted.proven} of ${counted.declared} behaviours the PR says changed`
      : `${opening}: ${tally}`;
  }

  return {
    text: `${opening}${unreadSuffix(proof)}`,
    changeProven,
    provenCount: counted?.proven ?? 0,
  };
}

export function answerHeadline(
  report: BehaviourReport,
  tail: string,
  checks?: { details: string; unsupported: boolean },
): string | undefined {
  const count = checks?.details && provenCount(report);

  if (count && !incompleteReason(report) && count.proven) {
    const change = showsChangedOutcome(report) ? "Test evidence changed. " : "";

    const note = checks?.unsupported
      ? "The assertions leave at least one declared outcome unconfirmed"
      : "The assertions match the linked catalogue wording";

    return `**${change}Policy accepts ${count.proven} of ${count.declared} declared ${count.declared === 1 ? "behaviour" : "behaviours"}. ${note}${unreadSuffix(report.declarationProof!)}.** · ${tail}`;
  }

  const opening = openingOf(report);

  return opening && `**${opening.text}.** · ${tail}`;
}

// Said once, under the opening line, when the proof it claims rests on a
// test BehaviorProof judged by reading its code, with no result from a run
// (.agents/ARCHITECTURE.md, "The summary line"). A browser test is judged
// that way, so a failing run reads the same as a passing one.
export const READ_NOT_RUN_NOTE =
  "_Proof is read from the test code. BehaviorProof did not run the tests: check that your own test run passes._";

// The tests the opening's claim rests on: each changed test whose own proof
// shows "Behaviour changed", and the evidence of each declared behaviour the
// record shows as proven. A count the shown behaviours cannot account for is
// taken to rest on reading, so the line is never left out.
function claimRestsOnReading(report: BehaviourReport): boolean {
  const opening = openingOf(report);

  if (!opening) return false;

  const tests: TestFact[] = [];

  if (opening.changeProven)
    for (const record of report.changeRecords)
      if (!record.removedBehaviour && provesChangedOutcome(report, record)) {
        const fact = entryFact(report, record);

        if (fact) tests.push(fact);
      }

  if (opening.provenCount > 0) {
    const proven = report.behaviours.filter(
      (behaviour) => behaviour.declaredInPr && behaviour.mapping === "complete",
    );

    if (proven.length < opening.provenCount) return true;

    tests.push(...proven.flatMap((behaviour) => behaviour.testEvidence));
  }

  return tests.some((fact) => !fact.needsResults);
}

export function readNotRunNote(report: BehaviourReport): string {
  return claimRestsOnReading(report) ? `\n${READ_NOT_RUN_NOTE}\n` : "";
}

// Said once, under the opening line, when no pull request description was
// given at all, as on a local run.
export const NO_DESCRIPTION_NOTE =
  "No pull request description was given, so nothing was checked against one. To check the changes against a description, run capture with `--pr-body-file <file>`.";

export function noDescriptionNote(report: BehaviourReport): string {
  return report.declarationProof?.noDescription
    ? `\n${NO_DESCRIPTION_NOTE}\n`
    : "";
}

export function headlineCounts(
  report: BehaviourReport,
  counts: string,
): string {
  const span = counts.slice(0, counts.lastIndexOf("** · ") + 2);

  return report.declarationProof ? `- **Change counts:** ${span}\n` : "";
}

export type ReportEnforcement = "advisory" | "blocking";

// The tail restates the status policy already decided; it never decides one.
// It is the one place the record states the status.
export function modeTail(
  report: BehaviourReport,
  enforcement: ReportEnforcement,
): string {
  if (enforcement === "advisory") return "advisory";

  if (report.hardFailure) return "blocking: cannot be approved until repaired";

  if (report.waiting) return "blocking: waiting for test results";

  if (report.reviewRequired) return "blocking: waiting for approval";

  return "blocking: nothing needs approval";
}
