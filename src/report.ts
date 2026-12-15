import { catalogueChecks } from "./report-attribution.js";
import type { CaptureArtifact } from "./types.js";
import {
  answerHeadline,
  modeTail,
  type ReportEnforcement,
  headlineCounts,
  noDescriptionNote,
  readNotRunNote,
  quietRecord as isQuiet,
} from "./report-headline.js";
import { splitGaps } from "./report-scope.js";
import {
  location,
  provenance,
  perEntry,
  renderProvedNothing,
  renderStillPinned,
  renderUnpinned,
  tableSafeCode,
} from "./report-removed.js";
import { acceptanceFailure, oneLineRecord } from "./report-compact.js";
import { reportCaution } from "./report-caution.js";
import { renderAssessment } from "./report-assessment.js";
import { factEdges } from "./fact-proof.js";
import {
  lostEdgeTail,
  renderAssertionCounts,
  verdictSentence,
  BARE_CHANGED_SENTENCE,
} from "./report-wording.js";
import { acceptanceCount } from "./catalogue-reasons.js";
import { renderCatalogueChange } from "./report-catalogue.js";
import { unbuiltBehaviour, unbuiltStatements } from "./unbuilt.js";
import { SPEC_UNREAD } from "./spec.js";
import {
  heldBackNote,
  budgetedSource,
  renderSource,
  suiteGrades,
} from "./report-source.js";
import {
  scriptIntentChanges,
  scriptFileLink,
  scriptProofNote,
  scriptReachSummary,
  scriptStatement,
} from "./script-record.js";
import {
  unmappedSegment,
  renderGithubChanges,
  commentOnlySegment,
  renderCodeChanged,
  fallbackLine,
  coverageList,
  coverageDetail,
  renderMapChange,
} from "./report-code.js";
import { changedUnreadFiles } from "./test-evidence.js";
import {
  descriptionState,
  type DescriptionState,
  headTestsUnread,
  isUnreadDeclarationGap,
  UNDECLARED_UNREAD_FILE,
} from "./unread-evidence.js";
import { type CoverageView } from "./coverage.js";
import { actionStatement } from "./deterministic-reviewer.js";
import { additionalLiteralTests } from "./literal-findings.js";
import { count } from "./english.js";
import {
  cappedDetailLines,
  declarationBadge,
  emphasise,
  statementLine,
  declarationText,
  FILE_LIMIT,
  fileList,
  supportFileLine,
  markdownText,
  markdownTextWithCode,
  recordContent,
} from "./markdown.js";
import { entryProof } from "./policy.js";
import type {
  ClaimAssessment,
  BehaviourReport,
  ChangeRecord,
  CapturedPathChange,
  CodeReport,
  ContractDelta,
  Orientation,
  SpecComparison,
  SpecUnproven,
  SpecUnstated,
} from "./types.js";

export type { ReportEnforcement } from "./report-headline.js";

type RenderOptions = {
  attribution?: { capture: CaptureArtifact; gate: BehaviourReport };

  assessment?: ClaimAssessment | undefined;
  headSha?: string;
  // The commit capture read the base tests at, for links to a deleted
  // test (#678). Without it a deleted test's place has no link.
  baseRef?: string;
  digest?: string;
  enforcement?: ReportEnforcement;
  // The Actions run that produced this record, so the reader can download
  // its `behaviorproof-report` artifact (report.json, inventory.md, and the
  // proposed catalogue.json) from the comment.
  runUrl?: string;
  // The configured test workflow and artifact, when results are configured,
  // so a waiting record can name what it waits for.
  testResults?: { workflow: string; artifact: string };
  coverage?: CoverageView;
  // Capture keeps rename details outside report.json and its digest.
  codeChanges?: CapturedPathChange[] | undefined;
};

const gapLine = (gap: BehaviourReport["gaps"][number]): string =>
  `  - ${gap.source !== "declared" ? markdownText(gap.description) : isUnreadDeclarationGap(gap.description) ? markdownTextWithCode(gap.description) : declarationText(gap.description)}`;

function readabilityNote(readability: Orientation | undefined): string {
  if (!readability || readability.score >= 70) return "";
  const reason = readability.deductions[0]?.reason ?? "hard to read";

  return `\n  <sub>Hard to read: ${markdownText(reason, 160)}</sub>`;
}

// With the PR description unread (#605), or none given, no change is called
// undeclared. With none given, a change has no badge at all.
function declaredBadge(
  record: ChangeRecord,
  description: DescriptionState,
): string {
  const badge = declarationBadge(record.declared, description);

  return badge ? ` · ${badge}` : "";
}

function isUndeclared(
  record: ChangeRecord,
  description: DescriptionState,
): boolean {
  return !record.declared && description === "read" && !isQuiet(record);
}

function intentBadge(
  record: ChangeRecord,
  description: DescriptionState,
): string {
  return isQuiet(record) && !record.declared
    ? ""
    : declaredBadge(record, description);
}

// A static skip and did-not-run results count as one thing: a test that
// does not run proves nothing.
function doesNotRun(record: ChangeRecord): boolean {
  return Boolean(record.skipped) || record.results === "did-not-run";
}

// Whether the entry shows what its test proves: the test runs. One that does
// not run, or may not run, proves nothing, so the entry shows no proves lines.
function proofShown(record: ChangeRecord): boolean {
  return !(doesNotRun(record) || record.skipUnknown);
}

// A test that does not run proves nothing, so the badge sits with the
// verdict rather than in the collapsed detail.
function skippedBadge(record: ChangeRecord): string {
  if (record.skipped) return ` · **does not run** (${record.skipped})`;

  return record.skipUnknown ? ` · **may not run** (${record.skipUnknown})` : "";
}

// Not proven yet, never a failure: the entry's results have not arrived
// (.agents/ARCHITECTURE.md, "Not proven yet"). With no results set up they
// never will, so the entry says that instead. Once they have, whatever the
// outcome, the entry says where they came from, once ("Results that exist").
function resultsBadge(record: ChangeRecord, resultsSetUp: boolean): string {
  if (record.results === undefined) return "";

  if (record.results !== "no-results")
    return " · Test results are from this pull request's own CI run.";

  return resultsSetUp
    ? " · No test results for this commit yet"
    : " · Test results are not set up, so this cannot be proven";
}

function isTestRecord(record: ChangeRecord): boolean {
  return record.kind === "test";
}

// Display only: an unaccepted, derived Playwright statement shows the user's
// actions as its When. report.json keeps the title-based statement.
function shownNow(report: BehaviourReport, record: ChangeRecord) {
  const now = record.now;

  if (!now || now.source === "catalogue" || record.declared) return now;

  const fact =
    record.facts ??
    report.behaviours
      .flatMap((behaviour) => behaviour.testEvidence)
      .find((test) => test.path === record.path && test.title === record.title);

  const shown = fact && actionStatement(fact, now.statement);

  return shown ? { ...now, statement: shown } : now;
}

function checkedLine(record: ChangeRecord, report: BehaviourReport): string {
  if (!report.results?.readable) return "";

  const testId =
    report.testChanges[report.changeRecords.indexOf(record)]?.testId;

  const result = report.results.joined.find((entry) => entry.testId === testId);

  const fact =
    record.facts ??
    report.behaviours
      .flatMap((entry) => entry.testEvidence)
      .find((entry) => entry.id === testId);

  if (!result?.steps || !fact || result.outcome === "no-results") return "";

  const outcome = {
    passed: "ran",
    failed: "failed",
    "timed-out": "timed out",
    "did-not-run": "did not run",
    unbuilt: "has undefined or pending steps",
  }[result.outcome];

  const asserted = result.steps
    .filter((part) => part.keyword === "Then")
    .reduce((sum, part) => sum + (part.asserted ?? 0), 0);

  const fields =
    result.outcome === "passed"
      ? ` · ${asserted || "no"} field${asserted === 1 ? "" : "s"} asserted`
      : "";

  return `\n  <br><sub>${factEdges(fact).join(", ") || "no edge tag"} · \`${tableSafeCode(`${fact.path}:${fact.line}`)}\` · ${outcome}${fields}</sub>`;
}

function renderPinned(
  record: ChangeRecord,
  shown: Set<ChangeRecord>,
  resultsSetUp: boolean,
  ref?: string,
  report?: BehaviourReport,
): string {
  const now = report ? shownNow(report, record) : record.now;

  const statementText = now
    ? emphasise(
        scriptStatement(record, now.statement),
        record.path,
        record.testKind === "script" ? 1400 : undefined,
      )
    : `**${markdownText(record.title, 140)}** (no behaviour statement could be derived)`;

  return `- ${statementText}\n${provenance(record, `${skippedBadge(record)}${declaredBadge(record, report ? descriptionState(report) : "read")}${resultsBadge(record, resultsSetUp)}`, ref)}${report ? checkedLine(record, report) : ""}${scriptProofNote(record)}${readabilityNote(record.readability)}${renderSource(record, shown)}`;
}

// Quiet labels leave the verdict names in report.json. "renamed" here is
// never the status of a moved file (see renderSupport).
const VERDICT_LABEL: Record<ContractDelta["verdict"], string> = {
  "code-changed": "**code changed**",
  retitled: "renamed",
  kept: "tidied",
  "journey-changed": "journey changed",
  widened: "widened",
  narrowed: "narrowed",
  changed: "changed",
};

const DIFF_LINE_LIMIT = 6;

// A leading "+" would start a new Markdown list item, so it is escaped;
// "−" (U+2212) is not a list marker.
function renderDiff(
  delta: ContractDelta["steps"],
  removedLabel: string,
  addedLabel: string,
  countChanges: NonNullable<ContractDelta["stepCountChanges"]> = [],
  helpers: Record<string, string> = {},
): string[] {
  const lines = [
    ...countChanges
      .slice(0, DIFF_LINE_LIMIT)
      .map(
        ({ step, before, after }) =>
          `  - ~ written ${count(before, "time")}, now ${after}: ${markdownTextWithCode(step, 160)}`,
      ),
    ...delta.removed
      .slice(0, DIFF_LINE_LIMIT)
      .map(
        (item) =>
          `  - − ${removedLabel}: ${markdownTextWithCode(item, 160)}${Object.hasOwn(helpers, item) && helpers[item] ? ` (in \`${tableSafeCode(helpers[item])}\`)` : ""}`,
      ),
    ...delta.added
      .slice(0, DIFF_LINE_LIMIT)
      .map(
        (item) =>
          `  - \\+ ${addedLabel}: ${markdownTextWithCode(item, 160)}${Object.hasOwn(helpers, item) && helpers[item] ? ` (in \`${tableSafeCode(helpers[item])}\`)` : ""}`,
      ),
  ];

  const hidden =
    Math.max(0, countChanges.length - DIFF_LINE_LIMIT) +
    Math.max(0, delta.removed.length - DIFF_LINE_LIMIT) +
    Math.max(0, delta.added.length - DIFF_LINE_LIMIT);

  if (hidden) lines.push(`  - …and ${hidden} more in \`report.json\`.`);

  return lines;
}

// A test can be linked to several accepted outcomes. PR order cannot
// establish which one (if any) replaced another.
function sharedCatalogueClaims(
  record: ChangeRecord,
  id: string | undefined,
  report: BehaviourReport,
) {
  if (!id || record.was?.source !== "catalogue" || !record.now) return false;

  const claims = report.behaviours.filter(
    (item) =>
      item.declaredInPr && item.testEvidence.some((test) => test.id === id),
  );

  return new Set(claims.map((item) => item.statement)).size > 1;
}

function renderIntentChange(
  record: ChangeRecord,
  shown: Set<ChangeRecord>,
  report: BehaviourReport,
  { coverage, codeChanges, headSha }: RenderOptions,
  catalogueIds?: Set<string>,
): string {
  const { contract, path } = record;
  const verdict = contract ? ` · ${VERDICT_LABEL[contract.verdict]}` : "";

  const lines = [
    `- **"${markdownText(record.title, 140)}"**${verdict}${intentBadge(record, descriptionState(report))}${skippedBadge(record)}${resultsBadge(record, report.results !== undefined)} · <sub>${record.testKind === "script" ? scriptFileLink(record, headSha) : `\`${tableSafeCode(location(record))}\``}${lostEdgeTail(record)}</sub>${checkedLine(record, report)}`,
  ];

  const id = report.testChanges[report.changeRecords.indexOf(record)]?.testId;

  if (record.declared && id && catalogueIds?.has(id))
    lines.push(
      "  - _The catalogue links this test to the declaration. The wording describes the intended outcome._",
    );

  const sameWording =
    record.was && record.now && record.was.statement === record.now.statement;

  if (record.testKind === "script" && contract) {
    lines.push(...scriptIntentChanges(record, contract));
  } else if (sharedCatalogueClaims(record, id, report)) {
    lines.push(
      "  - _Multiple declarations share this test. The assertion changes below cannot establish which wording changed._",
    );
  } else if (sameWording) {
    lines.push(
      `  - ${statementLine(record.was!.statement, path)} _(wording unchanged)_`,
    );
  } else {
    if (record.was) {
      const unaccepted =
        record.was.source === "base-test"
          ? " _(no accepted wording; read from the base test)_"
          : "";

      lines.push(
        `  - **Was:** ${statementLine(record.was!.statement, path)}${unaccepted}`,
      );
    } else {
      lines.push(
        "  - **Was:** _the base version of this test could not be read._",
      );
    }

    if (record.now) {
      lines.push(`  - **Now:** ${statementLine(record.now.statement, path)}`);
    } else {
      lines.push("  - **Now:** _the changed test could not be read._");
    }
  }

  // A test that does not run, or may not run, proves nothing, so no line
  // says what it proves.
  if (contract && record.testKind !== "script") {
    const shown = proofShown(record);

    const sentence = verdictSentence(
      contract,
      record.declared
        ? "declared"
        : descriptionState(report) === "read"
          ? "undeclared"
          : "unread",
    );

    // Under a shown − line and + line, the bare sentence says nothing more.
    const repeatsLines =
      shown &&
      sentence === BARE_CHANGED_SENTENCE &&
      contract.expectations.removed.length > 0 &&
      contract.expectations.added.length > 0;

    lines.push(
      ...(shown
        ? renderDiff(contract.expectations, "no longer proves", "now proves")
        : []),
      ...renderDiff(
        contract.steps,
        "no longer does",
        "now does",
        contract.stepCountChanges,
        contract.stepHelpers,
      ),
      ...(repeatsLines ? [] : [sentence]),
    );
  }

  // The Yes/Yes row of the core grid: one line, and nothing else changes.
  if (coverage?.output.read) {
    const ranges = coverage.intent.get(record) ?? [];

    if (ranges.length)
      lines.push(
        `  - This test runs the lines you changed: ${coverageList(ranges)}`,
      );

    const fallback = (record.codeChanged ?? []).filter(
      (path) =>
        coverage.output.paths.find((entry) => entry.path === path)
          ?.reachFallback ?? true,
    );

    if (fallback.length)
      lines.push(`  - ${fallbackLine(fallback, coverage.output)}`);
  } else if (record.codeChanged?.length)
    lines.push(
      `  - Code under this behaviour also changed: ${fileList(record.codeChanged, codeChanges, "moves")}`,
    );

  return (
    lines.concat(renderAssertionCounts(contract, DIFF_LINE_LIMIT)).join("\n") +
    scriptProofNote(record) +
    readabilityNote(record.readability) +
    renderSource(record, shown)
  );
}

function renderSupport(
  records: ChangeRecord[],
  description: DescriptionState,
): string {
  if (!records.length) return "";

  const lines = records.map((record) => supportFileLine(record, description));

  return `\n**Test helpers changed — ${records.length}**\n\n${lines.join("\n")}\n`;
}

// A spec can state far more than one comment should list. Everything is in
// `report.json` whatever this budget allows.
const SPEC_ENTRY_LIMIT = 10;

function overflow(total: number): string[] {
  return total > SPEC_ENTRY_LIMIT
    ? [`- …and ${total - SPEC_ENTRY_LIMIT} more in \`report.json\`.`]
    : [];
}

// Stated but not proven: the spec asked for it and no verified test pins it.
function renderUnproven(entry: SpecUnproven): string {
  return `- ${emphasise(entry.statement, entry.path)}\n  <sub>\`${tableSafeCode(`${entry.path}:${entry.line}`)}\` — \`${tableSafeCode(entry.key)}\` · ${markdownText(entry.reason, 160)}</sub>`;
}

// Proven but not stated: the suite pins it and no spec entry asked for it.
function renderUnstated(entry: SpecUnstated): string {
  const test = entry.tests[0];

  const where = test
    ? `\`${tableSafeCode(`${test.path}:${test.line}`)}\` — "${markdownText(test.title, 140)}"${entry.tests.length > 1 ? ` and ${entry.tests.length - 1} more` : ""}`
    : "no test recorded";

  return `- ${emphasise(entry.statement, test?.path)}\n  <sub>${where} · \`${tableSafeCode(entry.key)}\` · no spec entry states it</sub>`;
}

// The fourth section combines spec entries and unbuilt scenarios. It
// reports honestly in both directions and changes no status.
function renderSpec(
  spec: SpecComparison | undefined,
  unbuilt: SpecUnproven[],
): string {
  const entries = [...unbuilt, ...(spec?.unproven ?? [])];

  const unproven = [
    ...new Map(entries.map((entry) => [entry.key, entry])).values(),
  ];

  const parts: string[] = [];

  if (unproven.length)
    parts.push(
      section(
        "📋 Behaviours stated but not proven",
        [
          ...unproven.slice(0, SPEC_ENTRY_LIMIT).map(renderUnproven),
          ...overflow(unproven.length),
        ],
        "",
        unproven.length,
      ),
    );

  if (!spec) return parts.join("\n");

  if (spec.unstated.length) {
    const total = spec.unstated.length;

    const entries = [
      ...spec.unstated.slice(0, SPEC_ENTRY_LIMIT).map(renderUnstated),
      ...overflow(spec.unstated.length),
    ];

    parts.push(
      spec.unproven.length
        ? `\n**Behaviours proven but not stated — ${spec.unstated.length}**\n\n${entries.join("\n")}\n`
        : section("📋 Behaviours proven but not stated", entries, "", total),
    );
  }

  if (!parts.length) return "";

  return `${parts.join("")}\n_Stated intent comes from \`.behaviorproof/specs/\`. This comparison is advisory: it never changes the check._\n`;
}

function section(
  heading: string,
  entries: string[],
  footnote = "",
  total = entries.length,
): string {
  if (!entries.length) return "";

  return `\n### ${heading} — ${total}\n\n${entries.join("\n")}\n${footnote}`;
}

const WORKFLOW_CHANGED =
  "This pull request changes the workflow that produced its own test results.";

// The summary line (.agents/ARCHITECTURE.md, "The summary line"): a closed
// set of segments in a fixed order, each left out at zero. The counts come
// from the same lists the sections render, so the line and the record agree.
function summaryLine(input: {
  mapped: boolean;
  pinned: ChangeRecord[];
  notPinned: ChangeRecord[];
  changed: ChangeRecord[];
  unpinned: ChangeRecord[];
  stillPinned: ChangeRecord[];
  provedNothing: ChangeRecord[];
  support: ChangeRecord[];
  e2eFiles: number;
  unreadFiles: number;
  notRunning: ChangeRecord[];
  scriptsLeft: number;
  reach: { code: CodeReport | undefined; coverage: CoverageView | undefined };
  underCode: number;
  needsALook: number;
  unread: { description: DescriptionState; headTests: boolean };
  tail: string;
}): string {
  // Segments 5 and 6 count the labels the entries actually show.
  const labelled = (label: string) =>
    input.changed.filter(
      (record) =>
        record.contract && VERDICT_LABEL[record.contract.verdict] === label,
    ).length;

  const meaning = input.changed.filter((record) => !isQuiet(record));

  const undeclared = meaning.filter((record) =>
    isUndeclared(record, input.unread.description),
  ).length;

  const underCode = input.underCode;

  const segment = (total: number, one: string, many: string) =>
    total ? `${total} ${total === 1 ? one : many}` : "";

  const segments = [
    segment(
      input.pinned.length,
      input.mapped ? "new E2E test" : "new behaviour proven by E2E",
      input.mapped ? "new E2E tests" : "new behaviours proven by E2E",
    ),
    // Segment 11 keeps its number but renders straight after segment 1.
    segment(
      input.notPinned.length,
      "new behaviour not pinned",
      "new behaviours not pinned",
    ),
    meaning.length
      ? `${segment(meaning.length, "behaviour changed", "behaviours changed")}${undeclared ? ` (${undeclared} undeclared)` : ""}`
      : "",
    segment(underCode, "under changed code", "under changed code"),
    ...scriptReachSummary(input.reach.code, input.reach.code?.changes ?? []),
    needALookSegment(input.needsALook),
    segment(labelled("renamed"), "renamed", "renamed"),
    segment(labelled("tidied"), "tidied", "tidied"),
    segment(input.unpinned.length, "behaviour unpinned", "behaviours unpinned"),
    // Segment 15 keeps its number but renders straight after segment 7.
    segment(
      input.stillPinned.length,
      "deleted test still pinned",
      "deleted tests still pinned",
    ),
    // Segment 16 renders straight after segment 15 (#620).
    segment(
      input.provedNothing.length,
      "deleted test that proved nothing",
      "deleted tests that proved nothing",
    ),
    segment(
      input.support.length,
      "test helper changed",
      "test helpers changed",
    ),
    // Segment 12 keeps its number but renders straight after segment 8.
    segment(input.unreadFiles, "test file unread", "test files unread"),
    segment(input.e2eFiles, "E2E file changed", "E2E files changed"),
    unmappedSegment(input.reach.code, input.reach.coverage),
    commentOnlySegment(input.reach.code),
    segment(
      input.notRunning.length,
      "test that does not run",
      "tests that do not run",
    ),
    segment(
      input.scriptsLeft,
      "E2E file left the record",
      "E2E files left the record",
    ),
    // Segment 14: no count can say what the unread head tests changed.
    input.unread.headTests ? "head tests not all read" : "",
  ].filter(Boolean);

  const span = segments.length
    ? segments.join(" · ")
    : "No E2E tests or test helpers changed";

  return `**${span}** · ${input.tail}`;
}

function changedTests(records: ChangeRecord[]): ChangeRecord[] {
  return records.filter(
    (record) =>
      isTestRecord(record) &&
      (record.status === "modified" || record.status === "renamed"),
  );
}

// Segment 4 of the summary line: changed tests whose meaning moved (not
// renamed or tidied) plus behaviours under changed code. The commit status
// keeps this reach-map count. With coverage, the record counts its shown
// entries instead; only then can the two disagree (ADR 0011).
export function needALook(
  report: Pick<BehaviourReport, "changeRecords" | "code"> &
    Partial<Pick<BehaviourReport, "literalFindings">>,
): number {
  return (
    changedTests(report.changeRecords).filter((record) => !isQuiet(record))
      .length +
    (report.code?.behaviours.length ?? 0) +
    additionalLiteralTests(report)
  );
}

/** Segment 4 in its singular or plural form, or "" at zero. */
export function needALookSegment(total: number): string {
  return total
    ? `${total} ${total === 1 ? "needs a look" : "need a look"}`
    : "";
}

function summaryNeedsALook(
  report: BehaviourReport,
  coverage?: CoverageView,
): number {
  return (
    needALook(report) +
    (coverage?.output.read
      ? coverage.behaviours.length - (report.code?.behaviours.length ?? 0)
      : 0)
  );
}

function detailsActions(
  report: BehaviourReport,
  changedFacts: ChangeRecord[],
  hasGaps: boolean,
) {
  const unreadAssertion = changedFacts.some(
    ({ testKind, orientation }) =>
      testKind !== "script" &&
      orientation!.deductions.some(
        ({ principle, reason }) =>
          principle === "P3" && reason.includes("capture does not read"),
      ),
  );

  const orientationPrinciples = new Set(
    changedFacts.flatMap((record) =>
      record.orientation!.deductions.map(({ principle }) => principle),
    ),
  );

  const hasReadabilityDeductions = changedFacts.some(
    (record) => record.readability!.deductions.length > 0,
  );

  let improvement = hasReadabilityDeductions
    ? "make changed tests easier to read"
    : undefined;

  if (unreadAssertion)
    improvement =
      "use the test framework's own assertions so BehaviorProof can read the checks";
  else if (orientationPrinciples.has("P3") || orientationPrinciples.has("P4"))
    improvement = "make changed tests check observable results";
  else if (orientationPrinciples.has("P2"))
    improvement = "make changed tests exercise a user or product action";
  else if (orientationPrinciples.has("P5"))
    improvement = "use named product elements in changed tests";
  else if (orientationPrinciples.size)
    improvement = "review how changed tests exercise the product";

  return [
    ...(report.behaviours.some(
      (behaviour) => behaviour.mapping === "contradictory",
    )
      ? ["- [ ] **Action bugs** — investigate contradicted changed behaviour"]
      : []),
    ...(improvement ? [`- [ ] **Action improvements** — ${improvement}`] : []),
    ...(hasGaps
      ? ["- [ ] **Action gaps** — cover change-scoped behaviour gaps"]
      : []),
  ];
}

function unreadLines(report: BehaviourReport): string[] {
  const undeclaredUnread = new Set(
    report.hardFailureReasons.flatMap(
      (reason) => UNDECLARED_UNREAD_FILE.exec(reason)?.[1] ?? [],
    ),
  );

  const unparsed = report.unparsed.filter((entry) => entry.changed);

  return [
    ...unparsed
      .slice(0, 12)
      .map(
        (entry) =>
          `  - \`${tableSafeCode(`${entry.path}:${entry.line}`)}\` — ${markdownText(entry.reason)}${
            undeclaredUnread.has(entry.path) ? " · **undeclared**" : ""
          }`,
      ),
    ...(unparsed.length > 12
      ? [`  - …and ${unparsed.length - 12} more in \`report.json\`.`]
      : []),
  ];
}

function unlistedE2EFiles(report: BehaviourReport): string[] {
  const unreadPaths = new Set(report.unparsed.map(({ path }) => path));

  return (report.e2eFileChanges ?? []).filter((path) => !unreadPaths.has(path));
}

export function renderReport(
  report: BehaviourReport,
  options: RenderOptions = {},
): string {
  const { headSha, digest, assessment, enforcement = "advisory" } = options;
  // A deleted test's file and line are the base's, so its link is too.
  const baseRef = options.baseRef;

  // The waiting marker takes the hard-failure marker's place; the two never
  // appear together, because a hard failure ends the wait.
  const hardMarker = report.hardFailure
    ? "<!-- behaviorproof-hard-failure -->\n"
    : report.waiting
      ? "<!-- behaviorproof-waiting -->\n"
      : "";

  const shaMarker = headSha ? `<!-- behaviorproof-sha:${headSha} -->\n` : "";

  const header = `<!-- behaviorproof-report -->\n${hardMarker}${shaMarker}${digest ? `<!-- behaviorproof-digest:${digest} -->\n` : ""}`;

  const caution = reportCaution(report);

  const checks = reportChecks(options);

  const line =
    !checks.details &&
    oneLineRecord(report, {
      blocking: enforcement === "blocking",
      hasCaution: Boolean(caution),
      coverage: options.coverage,
      codeChanges: options.codeChanges,
    });

  if (line) return `${header}${recordContent(line)}\n`;

  const records = report.changeRecords;

  const added = records.filter((r) => isTestRecord(r) && r.status === "added");

  // A heading never says pinned for an entry that is not pinned: policy's
  // one judgement decides, from the same gaps the record lists.
  const isPinned = (test: ChangeRecord) => entryProof(report, test) === "proof";

  const pinned = added.filter(isPinned);

  const notPinned = added.filter(
    (record) => !isPinned(record) && !unbuiltBehaviour(report, record),
  );

  const changed = changedTests(records);

  // A deleted test the head may still hold, unread, makes no claim (#605).
  const readTests = records.filter(
    (record) => isTestRecord(record) && !record.headUnread,
  );

  const shownSource = budgetedSource(records);

  // A deleted test in several accepted entries reads once per entry, each
  // with its own wording and proof (#678).
  const deleted = readTests
    .filter((record) => record.status === "deleted")
    .flatMap((record) => perEntry(record, shownSource));

  // One rule for a deleted test, shared with the review and the headline
  // (#620): it lost its proof, another test still proves its behaviour, or
  // it proved nothing to lose.
  const provedNothing = deleted.filter((record) => record.provedNothing);

  const unpinned = deleted.filter(
    (record) => !record.stillProvenBy && !record.provedNothing,
  );

  const stillPinned = deleted.filter((record) => record.stillProvenBy);

  const support = records.filter((record) => record.kind === "support");

  const undeclaredChanges = changed.filter((record) =>
    isUndeclared(record, descriptionState(report)),
  );

  // Segment 10: a static skip and did-not-run results count as one thing.
  const notRunning = [...added, ...changed].filter(doesNotRun);

  const e2eFiles = unlistedE2EFiles(report);

  const underCode = options.coverage?.output.read
    ? options.coverage.behaviours.length
    : (report.code?.behaviours.length ?? 0);

  const summary = summaryLine({
    mapped: Boolean(checks.details),
    pinned,
    notPinned: added.filter((record) => !isPinned(record)),
    changed,
    unpinned,
    stillPinned,
    provedNothing,
    support,
    e2eFiles: e2eFiles.length,
    unreadFiles: changedUnreadFiles(report.unparsed),
    notRunning,
    scriptsLeft: report.scriptsLeftRecord?.length ?? 0,
    reach: { code: report.code, coverage: options.coverage },
    needsALook: summaryNeedsALook(report, options.coverage),
    underCode,
    unread: {
      description: descriptionState(report),
      headTests: headTestsUnread(report),
    },
    tail: modeTail(report, enforcement),
  });

  const changedUnread = report.unparsed.filter((entry) => entry.changed);

  const unreadNote = changedUnread.length
    ? `\n> BehaviorProof can't read ${count(changedUnread.length, "changed test entry", "changed test entries")}, so this record may under-count behaviours. Each one is listed in the details.\n`
    : "";

  // A report with no results block read no results at all: none are set up.
  const resultsSetUp = report.results !== undefined;

  // Results from a run whose workflow this pull request changes.
  const workflowNote =
    report.results?.readable && report.results.workflowChanged
      ? `\n> ${WORKFLOW_CHANGED}\n`
      : "";

  // The good-news sign needs a read description and, for every change under
  // it, a declaration and its own test proving the change, by the rule
  // behind "Behaviour changed" (showsChangedOutcome): proof by entryProof,
  // and a comparison whose outcomes can be read. Otherwise the warning sign.
  // entryProof already reads a skip, "may not run" and did-not-run results.
  const goodNews =
    !checks.unsupported &&
    descriptionState(report) === "read" &&
    changed.every(
      (record) =>
        record.declared &&
        entryProof(report, record) === "proof" &&
        record.contract !== undefined &&
        !record.contract.outcomesUnreadable,
    );

  const undeclaredFootnote = undeclaredChanges.length
    ? "\n_Undeclared: the PR description does not mention the change. If intended, declare it under “Behaviour changes”; if not, the test has drifted._\n"
    : "";

  const body =
    section(
      checks.details
        ? "New E2E tests with assertions"
        : "✅ New behaviours proven by E2E",
      pinned.map((record) =>
        renderPinned(record, shownSource, resultsSetUp, headSha, report),
      ),
      heldBackNote(pinned, shownSource),
    ) +
    section(
      "⭕ New behaviours not pinned",
      notPinned.map((record) =>
        renderPinned(record, shownSource, resultsSetUp, headSha, report),
      ),
      heldBackNote(notPinned, shownSource),
    ) +
    section(
      `${goodNews ? "🔁" : "⚠️"} Behaviour intent changes`,
      changed.map((record) =>
        renderIntentChange(record, shownSource, report, options, checks.ids),
      ),
      undeclaredFootnote + heldBackNote(changed, shownSource),
    ) +
    renderCodeChanged(report.code, options.coverage, options.codeChanges) +
    section(
      "❌ Behaviours no longer pinned",
      unpinned.map((record) => renderUnpinned(record, shownSource, baseRef)),
      heldBackNote(unpinned, shownSource),
    ) +
    section(
      "🗑️ Deleted tests whose behaviour is still pinned",
      stillPinned.map((record) =>
        renderStillPinned(record, shownSource, baseRef),
      ),
      heldBackNote(stillPinned, shownSource),
    ) +
    section(
      "🗑️ Deleted tests that proved nothing",
      provedNothing.map((record) =>
        renderProvedNothing(record, shownSource, baseRef),
      ),
      heldBackNote(provedNothing, shownSource),
    ) +
    renderSupport(support, descriptionState(report)) +
    (e2eFiles.length
      ? `\n**E2E files changed:** ${fileList(e2eFiles)}\n`
      : "") +
    renderMapChange(report.code) +
    renderGithubChanges(report.githubChanges) +
    renderCatalogueChange(report.catalogueChange) +
    renderSpec(report.spec, unbuiltStatements(report));

  const changedFacts = readTests.filter((record) => record.orientation);

  const suite = report.summary.suite;

  const changedLine = readTests.length
    ? `**Changed tests:** ${readTests.length}`
    : "";

  const gaps = splitGaps(report);

  const suiteDebt = gaps.suite.length
    ? `${count(gaps.suite.length, "gap")} in tests this PR does not change, in \`report.json\``
    : "";

  const suiteLine = suite
    ? `**Whole suite:** ${suiteGrades(suite)}${suite.unread ? ` · ${suite.unread} unread` : ""}${suiteDebt ? ` · ${suiteDebt}` : ""} — see \`inventory.md\``
    : suiteDebt
      ? `**Whole suite:** ${suiteDebt}`
      : "";

  const spec = report.spec;

  const specLine = spec?.notCompared
    ? `**Spec:** ${count(spec.entries, "stated behaviour")} not compared, because BehaviorProof could not read ${SPEC_UNREAD[spec.notCompared]}`
    : spec?.entries
      ? `**Spec:** ${spec.proven} of ${count(spec.entries, "stated behaviour")} proven · ${spec.coverage}% spec coverage${
          spec.unstated.length
            ? ` · ${count(spec.unstated.length, "proven behaviour")} not stated`
            : ""
        }${
          spec.proposals.length
            ? ` · ${count(spec.proposals.length, "wording change")} proposed in \`spec-changes.md\``
            : ""
        }`
      : "";

  const specUnreadLines = cappedDetailLines(
    spec?.unread ?? [],
    (entry) =>
      `  - \`${tableSafeCode(`${entry.path}:${entry.line}`)}\` — ${markdownText(entry.reason)}`,
  );

  const gapLines = cappedDetailLines(gaps.pr, gapLine);

  const unparsedLines = unreadLines(report);

  const actionLines = detailsActions(report, changedFacts, gaps.pr.length > 0);

  const artifact = options.runUrl
    ? `download \`behaviorproof-report\` from [this run's artifacts](${options.runUrl})`
    : "take this run's `behaviorproof-report` directory";

  const pendingWordings = acceptanceCount(report.hardFailureReasons);

  const accretion =
    added.length || changed.length || pendingWordings
      ? `\nTo accept new or changed wording, ${artifact} and commit its \`catalogue.json\` as \`.behaviorproof/catalogue.json\`.\n`
      : "";

  const waitingLine =
    report.waiting && options.testResults
      ? `**Test results:** waiting for the \`${tableSafeCode(options.testResults.artifact)}\` artifact from the \`${tableSafeCode(options.testResults.workflow)}\` workflow.`
      : "";

  const detailLines = [
    ...(changedLine ? [`- ${changedLine}`] : []),
    ...(waitingLine ? [`- ${waitingLine}`] : []),
    ...(options.coverage ? [coverageDetail(options.coverage)] : []),
    ...(suiteLine ? [`- ${suiteLine}`] : []),
    ...(specLine ? [`- ${specLine}`] : []),
    ...(specUnreadLines.length
      ? ["- **Unread spec entries:**", ...specUnreadLines]
      : []),
    ...(report.code?.unknownKeys.length
      ? [
          `- **Unknown reach keys:** ${[
            ...report.code.unknownKeys
              .slice(0, FILE_LIMIT)
              .map(
                (unknown) =>
                  `\`${tableSafeCode(unknown.key)}\` (${unknown.prefixes.map((prefix) => `\`${tableSafeCode(prefix)}\``).join(", ")})`,
              ),
            ...(report.code.unknownKeys.length > FILE_LIMIT
              ? [
                  `…and ${report.code.unknownKeys.length - FILE_LIMIT} more in \`report.json\``,
                ]
              : []),
          ].join(", ")}`,
        ]
      : []),
    ...(gapLines.length
      ? [`- **${count(gaps.pr.length, "gap")}:**`, ...gapLines]
      : []),
    ...(unparsedLines.length
      ? ["- **Unread test entries:**", ...unparsedLines]
      : []),
  ];

  const acceptance = pendingWordings
    ? `\n${acceptanceFailure(report, { blocking: enforcement === "blocking", how: "details" })}\n`
    : "";

  const details = `${acceptance}\n<details>\n<summary>Evidence and next steps</summary>\n\n${headlineCounts(report, summary)}${detailLines.join("\n")}\n${
    actionLines.length ? `\n${actionLines.join("\n")}\n` : ""
  }${accretion}\n</details>\n`;

  const approval =
    enforcement === "blocking" &&
    report.reviewRequired &&
    !report.hardFailure &&
    !report.waiting
      ? "\n- [ ] **Approve catalogue changes**\n"
      : "";

  const content = `## 🧭 BehaviorProof

${answerHeadline(report, modeTail(report, enforcement), checks) ?? summary}
${readNotRunNote(report)}${noDescriptionNote(report)}${caution}${checks.details}${workflowNote}${unreadNote}${body}${renderAssessment(assessment)}${details}${approval}
---
_Only changed E2E tests are shown. Full evidence: \`report.json\` and \`inventory.md\`._
`;

  return header + recordContent(content);
}

export function runtimeConfigNote(reason: string): string {
  return `\n> [!NOTE]\n> The .behaviorproof/config.json in the folder the report ran in is not a valid config (${recordContent(markdownText(reason, 200))}), so the report ignored its assessment settings.\n`;
}

function reportChecks(options: RenderOptions) {
  return options.attribution
    ? catalogueChecks(options.attribution.capture, options.attribution.gate)
    : { ids: undefined, details: "", unsupported: false };
}
