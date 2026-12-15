import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { afterAll, test } from "vitest";

import { harness, removeRunnerTemps } from "./action-harness.js";
import { headingDisagreements } from "./heading-property.js";
import {
  buildAll,
  finished,
  goldenFiles,
  HEAD_SHA,
  PASSED_ADDED,
  PAY_ID,
  REFUND_ID,
  resultsFile,
  ROWS,
  RUNNING,
  runState,
  storedArchive,
  STATES,
  type Built,
  type Outcome,
} from "./results-states.js";

afterAll(removeRunnerTemps);

// Goldens and the dogfood proof from a synthetic
// capture and synthetic results. Each state goes through the real `report`
// command and the report action's shipped gate, upsert and status scripts
// (test/results-states.ts), and its record, report.json and status are frozen
// in docs/proof/dogfood. Every string below is copied from
// .agents/ARCHITECTURE.md ("The commit status", "Test results on the
// record", "The section headings", "The summary line").

const SOURCE = "Test results are from this pull request's own CI run.";
const NO_RESULTS = "No test results for this commit yet";
const WAITING_TAIL = "blocking: waiting for test results";
const APPROVAL_TAIL = "blocking: waiting for approval";
const REPAIR_TAIL = "blocking: cannot be approved until repaired";
const WAITING_MARKER = "<!-- behaviorproof-waiting -->";
const HARD_MARKER = "<!-- behaviorproof-hard-failure -->";

const WAITING_DETAIL_TEMPLATE =
  "- **Test results:** waiting for the `<artifact>` artifact from the `<workflow>` workflow.";

const WAITING_DETAIL =
  "- **Test results:** waiting for the `test-results` artifact from the `Tests` workflow.";

const Q2 =
  "This pull request changes the workflow that produced its own test results.";

const ACCEPTED_TEMPLATE =
  "Accepted catalogue behaviour <key> no longer has complete E2E proof.";

const ACCEPTED = ACCEPTED_TEMPLATE.replace("<key>", "pays-by-card");
const APPROVE_BOX = "- [ ] **Approve catalogue changes**";

// No reach map is configured in these states, so the one-line record adds
// the can't-link sentence and its setup link (#614).
const ONE_LINE_CODE_ONLY =
  "Production code changed; no E2E proof changed. `src/checkout.ts`.\nBehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)";

const PENDING = "pending · Waiting for test results for this commit";
const SIGN_OFF = "failure · Behaviour changes need sign-off in the PR report";

const BLOCKED =
  "failure · Behaviour coverage is incomplete and cannot be approved";

const NOTHING = "success · No behaviour changes require review";
const SEGMENT_10 = "1 test that does not run";

// A heading never says pinned for an entry that is not pinned.
const PINNED_HEADING = "### ✅ New behaviours proven by E2E — N";
const NOT_PINNED_HEADING = "### ⭕ New behaviours not pinned — N";
const PINNED_ONE = "1 new behaviour proven by E2E";
const NOT_PINNED_ONE = "1 new behaviour not pinned";
const ADVISORY_TAIL = "advisory";
const ADVISORY_FOUND = "success · Advisory: behaviour changes found";
const one = (heading: string) => heading.replace("— N", "— 1");

const sentence = {
  timedOut: 'Test "<title>" (<path>) timed out after <duration>: "<message>".',
  failed: 'Test "<title>" (<path>) failed: "<message>".',
};

const fill = (template: string, values: Record<string, string>) =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.replace(`<${key}>`, value),
    template,
  );

const PAY_FAILED = fill(sentence.failed, {
  title: "pays by card",
  path: "e2e/payment.spec.ts",
  message: 'expected "Payment complete" to be visible',
});

const REFUND_FAILED = fill(sentence.failed, {
  title: "refunds a payment",
  path: "e2e/payment.spec.ts",
  message: 'expected "Refund issued" to be visible',
});

const PAY_TIMED_OUT = fill(sentence.timedOut, {
  title: "pays by card",
  path: "e2e/payment.spec.ts",
  duration: "5.0s",
  message: "waiting for PaymentCompleted",
});

const REFUND_TIMED_OUT = fill(sentence.timedOut, {
  title: "refunds a payment",
  path: "e2e/payment.spec.ts",
  duration: "30.0s",
  message: "waiting for RefundIssued",
});

const COLLAPSED_TIMED_OUT = fill(sentence.timedOut, {
  title: "refunds a payment",
  path: "e2e/payment.spec.ts",
  duration: "12.0s",
  message: "waiting for RefundIssued on webkit",
});

// The unreadable results reasons, in the architecture's order, as the cases
// give them.
const UNREADABLE = [
  "no pull_request run of the test workflow",
  "no pull_request run of the test workflow in this repository",
  "no run of the test workflow for the head commit",
  "no completed run of the test workflow for the head commit",
  "the run has no results artifact",
  "the results artifact is from another attempt of the run",
  "the results artifact has expired",
  "the results artifact declares 10,485,761 bytes, more than the 10,485,760-byte cap",
  "the downloaded artifact has 10,485,761 bytes, more than the 10,485,760-byte cap",
  "the artifact is not a readable zip archive",
  "the archive holds 2 entries, not exactly one",
  "the archive entry's path escapes the archive",
  "the archive entry is a link",
  "the archive entry is not a regular file",
  "the archive entry is not a .json file",
  "the archive entry is encrypted or uses an unsupported compression method",
  "the archive entry declares 10,485,761 bytes, more than the 10,485,760-byte cap",
  "the archive entry's local and central headers disagree",
  "the archive entry unpacks to more than the 10,485,760-byte cap",
  "the archive entry declares 296 bytes but unpacks to 291",
  "the archive entry fails its CRC-32 check",
  "the results are not valid UTF-8 JSON",
  "the results fail the schema at the top level: unrecognized_keys",
  "the results are for another commit",
];

// The architecture writes counts as N and M, and the schema reason with a
// placeholder path; the cases give real values.
function architectureForm(reason: string): string {
  let seen = 0;

  return reason
    .replace(/\d[\d,]*(?=\s*bytes but|\s*entries|\s*bytes, more|$)/g, () =>
      seen++ === 0 ? "N" : "M",
    )
    .replace("the top level: unrecognized_keys", "<path>: <zod issue code>");
}

let builtOnce: Promise<Built> | undefined;
const built = () => (builtOnce ??= buildAll());

const state = async (name: string): Promise<Outcome> => {
  const outcome = (await built()).states.get(name);
  assert.ok(outcome, name);

  return outcome;
};

const json = (outcome: Outcome) => JSON.parse(outcome.json);

const withoutDigest = (text: string) =>
  text.replace(/<!-- behaviorproof-digest:[0-9a-f]{12} -->/, "");

// Not pinned: the new scenario is not proof, so its behaviour is partial with
// a gap, and it adds no hard failure. The pull request commits its entry, so
// the accepted-entry keep rule keeps it in the proposed catalogue: one red run
// never drops an entry.
function assertNotPinned(outcome: Outcome) {
  assertHeadedNotPinned(outcome);
  const report = json(outcome);

  const refunds = report.behaviours.find(
    (b: { key: string }) => b.key === "refunds-a-payment",
  );

  assert.equal(refunds.mapping, "partial");
  assert.equal(refunds.resultsTookProof, true);
  assert.ok(
    report.gaps.some(
      (gap: { behaviourKey?: string }) => gap.behaviourKey === refunds.key,
    ),
  );
  assert.equal(report.hardFailure, false);
  assert.deepEqual(outcome.catalogue.sort(), [
    "pays-by-card",
    "refunds-a-payment",
  ]);
}

// The heading and segment 11 say what the entry says: the new
// scenario is counted and headed as not pinned, never as pinned.
function assertHeadedNotPinned(outcome: Outcome) {
  assert.ok(outcome.md.includes(`\n${one(NOT_PINNED_HEADING)}\n`), outcome.md);
  assert.ok(outcome.md.includes(`**${NOT_PINNED_ONE}`), outcome.md);
  assert.ok(!outcome.md.includes(PINNED_HEADING.replace(" — N", "")));
  assert.ok(!outcome.md.includes(PINNED_ONE));
}

test("the strings the synthetic states render are the ones the architecture writes down", async () => {
  const architecture = readFileSync(".agents/ARCHITECTURE.md", "utf8");

  for (const text of [
    SOURCE,
    NO_RESULTS,
    WAITING_TAIL,
    APPROVAL_TAIL,
    REPAIR_TAIL,
    WAITING_MARKER,
    WAITING_DETAIL_TEMPLATE,
    Q2,
    ACCEPTED_TEMPLATE,
    `\`${PINNED_HEADING}\``,
    `\`${NOT_PINNED_HEADING}\``,
    `\`${PINNED_ONE}\``,
    `\`${NOT_PINNED_ONE}\``,
    `- \`${ADVISORY_TAIL}\``,
    ADVISORY_FOUND.split(" · ")[1]!,
    sentence.timedOut,
    sentence.failed,
    ...[PENDING, SIGN_OFF, BLOCKED, NOTHING].map(
      (status) => status.split(" · ")[1]!,
    ),
  ])
    assert.ok(architecture.includes(text), text);

  for (const reason of UNREADABLE)
    assert.ok(architecture.includes(architectureForm(reason)), reason);

  // Each string is frozen in the golden that shows it.
  const golden = (name: string) =>
    readFileSync(`docs/proof/dogfood/${name}.md`, "utf8");

  assert.ok(golden("16-results-waiting").includes(NO_RESULTS));
  assert.ok(golden("16-results-waiting").includes(WAITING_DETAIL));
  assert.ok(golden("16-results-waiting").includes(WAITING_MARKER));
  assert.ok(golden("16-results-waiting").includes(WAITING_TAIL));
  assert.ok(golden("18-results-passed-added").includes(SOURCE));
  assert.ok(golden("19-results-failed-untouched").includes(PAY_FAILED));
  assert.ok(golden("19-results-failed-untouched").includes(ACCEPTED));
  assert.ok(golden("20-results-failed-added").includes(REFUND_FAILED));
  assert.ok(golden("23-results-timed-out-untouched").includes(PAY_TIMED_OUT));
  assert.ok(golden("24-results-timed-out-added").includes(REFUND_TIMED_OUT));
  assert.ok(golden("25-results-collapse").includes(COLLAPSED_TIMED_OUT));
  assert.ok(golden("28-results-workflow-changed").includes(`\n> ${Q2}\n`));

  // Passed is headed pinned; no results, failed, did not run and timed
  // out are headed not pinned.
  for (const name of ["18-results-passed-added", "26-results-unmatched"]) {
    assert.ok(golden(name).includes(`\n${one(PINNED_HEADING)}\n`), name);
    assert.ok(golden(name).includes(`**${PINNED_ONE}**`), name);
  }

  for (const name of [
    "16-results-waiting",
    "20-results-failed-added",
    "22-results-did-not-run-added",
    "24-results-timed-out-added",
    "25-results-collapse",
    "27-results-unreadable",
    "29-results-waiting-advisory",
  ]) {
    assert.ok(golden(name).includes(`\n${one(NOT_PINNED_HEADING)}\n`), name);
    assert.ok(golden(name).includes(`**${NOT_PINNED_ONE}`), name);
    assert.ok(!golden(name).includes(PINNED_ONE), name);
  }

  assert.ok(
    golden("29-results-waiting-advisory").includes(` · ${ADVISORY_TAIL}\n`),
  );

  const cases = readFileSync(
    "docs/proof/dogfood/27-results-unreadable.cases.md",
    "utf8",
  );

  for (const reason of UNREADABLE) assert.ok(cases.includes(`\`${reason}\``));
});

test("dogfood: every synthetic state's record, report.json and status match its golden byte for byte", async () => {
  const files = goldenFiles(await built());
  assert.equal(files.size, STATES.length * 3 + 1);

  for (const [file, content] of files) {
    assert.ok(existsSync(file), `${file} is missing`);
    assert.equal(readFileSync(file, "utf8"), content, file);
  }
});

test("no results, on a pull request that touches no scenario: not proven yet, and it never waits", async () => {
  const outcome = await state("15-results-none-untouched");
  assert.equal(outcome.status, NOTHING);
  assert.ok(outcome.md.endsWith(ONE_LINE_CODE_ONLY));
  assert.ok(!outcome.md.includes(WAITING_MARKER));
  const report = json(outcome);
  assert.equal("waiting" in report, false);
  assert.equal(report.hardFailure, false);
  assert.deepEqual(report.results, {
    readable: false,
    reason: "no completed run of the test workflow for the head commit",
  });
  assert.equal(report.behaviours[0].mapping, "not-proven-yet");
  // Not proven yet stays in summary.missing, and the accepted entry is kept.
  assert.equal(report.summary.missing, 1);
  assert.deepEqual(outcome.catalogue, ["pays-by-card"]);
});

test("waiting, in blocking mode: the tail, the badge, the detail line, the hidden marker, no approve box, a pending status, and the approve workflow refuses it", async () => {
  const outcome = await state("16-results-waiting");
  assert.equal(outcome.status, PENDING);
  assert.equal(outcome.gate["waiting"], "true");
  assert.equal(outcome.gate["green"], "false");
  assert.ok(outcome.md.includes(`· ${WAITING_TAIL}\n`));
  assert.ok(outcome.md.includes(` · ${NO_RESULTS}</sub>`));
  assert.ok(outcome.md.includes(`\n${WAITING_DETAIL}\n`));
  assert.ok(outcome.md.includes(`${WAITING_MARKER}\n`));
  assert.ok(!outcome.md.includes(HARD_MARKER));
  assert.ok(!outcome.md.includes("Approve catalogue changes"));
  assert.ok(!outcome.md.includes(SOURCE));
  assertHeadedNotPinned(outcome);
  assert.equal(json(outcome).waiting, true);
  // A person with write access edits the comment: nothing is written.
  assert.equal(await outcome.approve(), "no status written");
  // Accepting it now would drop neither entry: both are only not proven yet.
  assert.deepEqual(outcome.catalogue.sort(), [
    "pays-by-card",
    "refunds-a-payment",
  ]);
  assert.deepEqual(
    json(outcome).behaviours.map((b: { mapping: string }) => b.mapping),
    ["not-proven-yet", "not-proven-yet"],
  );
});

test("passed: proof on an untouched accepted entry changes nothing; on a new scenario it carries the source sentence once and still needs approval, never green", async () => {
  const untouched = await state("17-results-passed-untouched");
  assert.equal(untouched.status, NOTHING);
  assert.ok(untouched.md.endsWith(ONE_LINE_CODE_ONLY));
  assert.equal(json(untouched).behaviours[0].mapping, "complete");
  const added = await state("18-results-passed-added");
  assert.equal(added.status, SIGN_OFF);
  assert.equal(added.gate["green"], "false");
  assert.equal(added.md.split(SOURCE).length - 1, 1);
  assert.ok(added.md.includes(`· ${APPROVAL_TAIL}\n`));
  assert.ok(added.md.includes(APPROVE_BOX));
  // Passed results pin it: the heading says so.
  assert.ok(added.md.includes(`\n${one(PINNED_HEADING)}\n`));
  assert.ok(
    added.md.includes(
      `**E2E tests prove 1 of 1 behaviours the PR says changed.** · ${APPROVAL_TAIL}`,
    ),
  );
  assert.ok(!added.md.includes(NOT_PINNED_ONE));
  assert.deepEqual(added.catalogue.sort(), [
    "pays-by-card",
    "refunds-a-payment",
  ]);
  // Only a person's approval of this exact record turns it green.
  assert.equal(
    await added.approve(),
    `success · Approved by @ben · report:${added.digest}`,
  );
});

test("failed: on an untouched accepted entry it is the existing hard failure with the sentence as a gap; on a new scenario it is not pinned, never a hard failure", async () => {
  const untouched = await state("19-results-failed-untouched");
  assert.equal(untouched.status, BLOCKED);
  assert.ok(untouched.md.includes(`> - ${ACCEPTED}\n`));
  assert.ok(untouched.md.includes(`· ${REPAIR_TAIL}\n`));
  assert.ok(!untouched.md.includes(APPROVE_BOX));

  const caution = untouched.md
    .slice(untouched.md.indexOf("[!CAUTION]"))
    .split("\n\n")[0]!;

  assert.ok(!caution.includes(PAY_FAILED), "never in the caution");
  assert.ok(untouched.md.includes(`  - ${PAY_FAILED}\n`));
  assert.deepEqual(json(untouched).hardFailureReasons, [ACCEPTED]);
  // The accepted entry stays in the catalogue.
  assert.deepEqual(untouched.catalogue, ["pays-by-card"]);

  const added = await state("20-results-failed-added");
  assert.equal(added.status, SIGN_OFF);
  assert.equal(json(added).hardFailure, false);
  assert.ok(added.md.includes(`  - ${REFUND_FAILED}\n`));
  assert.ok(added.md.includes(` · ${SOURCE}</sub>`));
  assertNotPinned(added);
});

test("did not run: on an untouched accepted entry it is the existing hard failure; on a new scenario it is not pinned and counted in segment 10; no row reads the same as a did-not-run row", async () => {
  const untouched = await state("21-results-did-not-run-untouched");
  assert.equal(untouched.status, BLOCKED);
  assert.deepEqual(json(untouched).hardFailureReasons, [ACCEPTED]);
  assert.ok(!untouched.md.includes(SEGMENT_10));
  const added = await state("22-results-did-not-run-added");
  assert.equal(added.status, SIGN_OFF);
  assert.equal(json(added).hardFailure, false);
  assert.ok(added.md.includes(`**${NOT_PINNED_ONE} · ${SEGMENT_10}**`));
  assert.ok(added.md.includes(` · ${SOURCE}</sub>`));
  assertNotPinned(added);

  // Readable results with no row for the new test: the same record.
  const noRow = await runState(
    "added",
    finished(storedArchive(resultsFile([ROWS.pay("passed")]))),
  );

  assert.equal(withoutDigest(noRow.md), withoutDigest(added.md));

  // report.json differs only by the archive's hash and the explicit row's
  // provenance: both join as did not run, read by policy.
  const strip = (outcome: Outcome) => {
    const report = json(outcome);
    delete report.results.artifactSha256;

    for (const entry of report.results.joined) {
      delete entry.path;
      delete entry.line;
    }

    return report;
  };

  assert.deepEqual(strip(noRow), strip(added));
  assert.equal(noRow.status, added.status);
});

test("timed out: on an untouched accepted entry once results exist it hard-fails whichever pull request it is; on a new scenario it is not pinned, with the sentence as a gap", async () => {
  const untouched = await state("23-results-timed-out-untouched");
  assert.equal(untouched.status, BLOCKED);
  assert.deepEqual(json(untouched).hardFailureReasons, [ACCEPTED]);
  assert.ok(untouched.md.includes(`  - ${PAY_TIMED_OUT}\n`));
  const added = await state("24-results-timed-out-added");
  assert.equal(added.status, SIGN_OFF);
  assert.equal(json(added).hardFailure, false);
  assert.ok(added.md.includes(`  - ${REFUND_TIMED_OUT}\n`));
  assertNotPinned(added);
});

test("collapse: several rows for one test ID give the worst outcome, with the first winning row's message and duration", async () => {
  const outcome = await state("25-results-collapse");

  // SAFETY: The collapse state produces readable results with joined rows.
  const joined = json(outcome).results.joined as {
    testId: string;
    outcome: string;
    message?: string;
    durationMs?: number;
  }[];

  assert.deepEqual(
    joined.map((entry) => [entry.testId, entry.outcome]),
    [
      [PAY_ID, "passed"],
      [REFUND_ID, "timed-out"],
    ],
  );
  assert.equal(joined[1]!.message, "waiting for RefundIssued on webkit");
  assert.equal(joined[1]!.durationMs, 12000);
  assert.ok(outcome.md.includes(`  - ${COLLAPSED_TIMED_OUT}\n`));
  assert.ok(!outcome.md.includes("on firefox"));
  assert.ok(!outcome.md.includes("stayed disabled"));
  assert.equal(outcome.status, SIGN_OFF);
  // One passed row does not pin it: the worst outcome decides the heading.
  assertHeadedNotPinned(outcome);
});

test("unmatched rows are listed in report.json and change nothing else", async () => {
  const passed = await state("18-results-passed-added");
  const unmatched = await state("26-results-unmatched");
  const report = json(unmatched);
  assert.deepEqual(
    report.results.unmatched.map((row: { testId: string }) => row.testId),
    [
      "e2e/payment.spec.ts::000000000000",
      "features/old-checkout.feature::ba9876543210",
    ],
  );
  const expected = json(passed);
  expected.results.unmatched = report.results.unmatched;
  expected.results.artifactSha256 = report.results.artifactSha256;
  assert.deepEqual(report, expected);
  assert.equal(withoutDigest(unmatched.md), withoutDigest(passed.md));
  assert.equal(unmatched.status, passed.status);
});

test("every unreadable case gives no results and never proof: the waiting record with its reason, and a pending status", async () => {
  const { cases } = await built();
  const waiting = await state("16-results-waiting");
  assert.deepEqual(
    cases.map((c) => c.reason),
    UNREADABLE,
  );

  for (const c of cases) {
    assert.equal(c.status, PENDING, c.label);
    assert.equal(withoutDigest(c.md), withoutDigest(waiting.md), c.label);
    const expected = json(waiting);
    expected.results.reason = c.reason;
    assert.deepEqual(JSON.parse(c.json), expected, c.label);
  }

  const shown = await state("27-results-unreadable");
  assert.equal(shown.json, cases.at(-1)!.json);
});

test("results arriving for the same commit re-render the record, change the digest, and reopen an earlier approval", async () => {
  const h = harness(132, HEAD_SHA);
  const waiting = await runState("added", RUNNING, h);
  assert.equal(waiting.status, PENDING);
  // An approval bound to the waiting record's digest.
  h.state.statuses.push({
    sha: HEAD_SHA,
    context: "BehaviorProof",
    state: "success",
    description: `Approved by @ben · report:${waiting.digest}`,
  });
  const arrived = await runState("added", PASSED_ADDED(), h);
  assert.notEqual(arrived.digest, waiting.digest);
  assert.equal(arrived.gate["approved"], "false");
  assert.equal(arrived.status, SIGN_OFF);
  // The one record comment now holds the passed state's golden.
  assert.equal(arrived.md, (await state("18-results-passed-added")).md);
  assert.equal(h.state.comments.length, 1);
});

test("order independence: capture-first and tests-first give the same final record, report.json and status", async () => {
  const sequence = async (
    lookups: (() => ReturnType<typeof PASSED_ADDED>)[],
  ) => {
    const h = harness(132, HEAD_SHA);
    let last: Outcome | undefined;

    for (const lookup of lookups) last = await runState("added", lookup(), h);

    return { md: last!.md, json: last!.json, status: last!.status };
  };

  const captureFirst = await sequence([() => RUNNING, PASSED_ADDED]);
  const testsFirst = await sequence([PASSED_ADDED, PASSED_ADDED]);
  assert.deepEqual(testsFirst, captureFirst);
  const golden = await state("18-results-passed-added");
  assert.deepEqual(captureFirst, {
    md: golden.md,
    json: golden.json,
    status: golden.status,
  });
});

test("passed results from a run whose workflow the pull request changes need review and say so; the same results without the edit post the one-line record", async () => {
  const changed = await state("28-results-workflow-changed");

  assert.ok(
    changed.md.includes(
      "**Files under `.github/` changed:** `.github/workflows/tests.yml`",
    ),
  );
  assert.doesNotMatch(changed.md, /BehaviorProof can't yet link app code/);
  assert.equal(
    changed.status,
    "failure · No E2E proof changed. Sign-off needed in the PR report",
  );
  assert.ok(changed.md.includes(`\n> ${Q2}\n`));
  assert.ok(changed.md.includes(`· ${APPROVAL_TAIL}\n`));
  assert.ok(changed.md.includes(APPROVE_BOX));
  const report = json(changed);
  assert.equal(report.reviewRequired, true);
  assert.equal(report.results.workflowChanged, true);
  assert.equal(
    await changed.approve(),
    `success · Approved by @ben · report:${changed.digest}`,
  );
  const unchanged = await state("17-results-passed-untouched");
  assert.ok(unchanged.md.endsWith(ONE_LINE_CODE_ONLY));
  assert.equal(json(unchanged).results.workflowChanged, false);
});

test("advisory mode while a new scenario waits: the status follows the advisory description, and the record keeps the waiting marker, badge and detail line under its own advisory tail", async () => {
  const advisory = await state("29-results-waiting-advisory");
  const blocking = await state("16-results-waiting");
  // Never pending: advisory mode never shows the waiting row.
  assert.equal(advisory.status, ADVISORY_FOUND);
  assert.equal(advisory.gate["waiting"], "true");
  assert.equal(advisory.gate["green"], "true");
  // The record still says it is waiting, and what for.
  assert.ok(advisory.md.includes(`${WAITING_MARKER}\n`));
  assert.ok(advisory.md.includes(` · ${NO_RESULTS}</sub>`));
  assert.ok(advisory.md.includes(`\n${WAITING_DETAIL}\n`));
  assert.ok(!advisory.md.includes(HARD_MARKER));
  assert.ok(!advisory.md.includes("Approve catalogue changes"));
  assertHeadedNotPinned(advisory);
  // The tail is advisory mode's own, as the architecture lists it; the rest
  // of the record, report.json and the digest are state 16's.
  assert.ok(
    advisory.md.includes(
      `**Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour.** · ${ADVISORY_TAIL}\n`,
    ),
  );
  assert.ok(!advisory.md.includes(WAITING_TAIL));
  assert.equal(
    advisory.md.replace(`· ${ADVISORY_TAIL}\n`, `· ${WAITING_TAIL}\n`),
    blocking.md,
  );
  assert.equal(advisory.json, blocking.json);
  assert.equal(advisory.digest, blocking.digest);
  // The approve workflow refuses a waiting record in either mode.
  assert.equal(await advisory.approve(), "no status written");
});

test("every added test is headed by its own code-proven proof in every synthetic state and every unreadable case", async () => {
  const { states, cases } = await built();
  assert.equal(states.size, STATES.length);

  for (const [name, outcome] of states)
    assert.deepEqual(headingDisagreements(json(outcome), outcome.md), [], name);

  for (const c of cases)
    assert.deepEqual(
      headingDisagreements(JSON.parse(c.json), c.md),
      [],
      c.label,
    );
});
