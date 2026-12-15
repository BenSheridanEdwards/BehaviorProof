import { createHash } from "node:crypto";
import { acceptanceCount, isAcceptanceReason } from "./catalogue-reasons.js";
import type {
  BehaviourReport,
  ChangedFileGroup,
  CapturedPathChange,
} from "./types.js";
import type { CoverageView } from "./coverage.js";
import { pathsNeedingSetup, setupSentence } from "./report-code.js";
import { splitGaps } from "./report-scope.js";
import {
  COMPACT_NO_CHANGES,
  COMPACT_NONE_AGREES,
  COMPACT_NONE_SCOPE_NARROWED,
  COMPACT_NONE_UNCONFIRMED,
  FILE_LIMIT,
  displayKey,
  fileList,
  markdownText,
  oneLineText,
} from "./markdown.js";
import { count } from "./english.js";

const CATALOGUE_FILE = ".behaviorproof/catalogue.json";

type CompactRecordOptions = {
  blocking: boolean;
  coverage?: CoverageView | undefined;
  hasCaution: boolean;
  codeChanges?: CapturedPathChange[] | undefined;
};

function changedBehaviourInput(report: BehaviourReport): boolean {
  return [
    report.changeRecords.length,
    report.testChanges.length,
    report.e2eFileChanges?.length,
    report.githubChanges?.some(
      ({ status }) => status !== "added" && status !== "modified",
    ),
    report.code?.changes.length,
    report.code?.behaviours.length,
    report.code?.scriptReach?.length,
    report.code?.mapChange,
    report.specChanges?.length,
    report.scriptsLeftRecord?.length,
    report.literalFindings?.length,
  ].some(Boolean);
}

function incompleteRecord(report: BehaviourReport): boolean {
  return [
    needsRepair(report),
    !report.summary.suite?.tests && report.unparsed.length > 0,
    report.waiting,
    report.unparsed.some((entry) => entry.changed),
    report.results?.readable && report.results.workflowChanged,
    report.catalogueChange?.removed.length,
  ].some(Boolean);
}

const GROUP_LABEL = {
  ci: "CI",
  docs: "docs",
  setup: "BehaviorProof setup",
  other: "other",
};

function catalogueCounts(change: BehaviourReport["catalogueChange"]): string {
  if (!change) return "";

  return [
    change.added.length
      ? `${change.added.length} accepted behaviour${change.added.length === 1 ? "" : "s"} added`
      : "",
    change.changed.length
      ? `${change.changed.length} accepted wording${change.changed.length === 1 ? "" : "s"} changed`
      : "",
  ]
    .filter(Boolean)
    .join(" and ");
}

function groupText(group: ChangedFileGroup, catalogue: string): string {
  const paths = group.paths ?? [group.example];

  const shown = paths
    .slice(0, FILE_LIMIT)
    .map(
      (path) =>
        fileList([path]) +
        (path === CATALOGUE_FILE && catalogue ? ` with ${catalogue}` : ""),
    );

  const remaining = group.count - shown.length;

  if (remaining > 0)
    shown.push(
      `…and ${remaining} more${group.paths ? " in `report.json`" : ""}`,
    );

  return `${GROUP_LABEL[group.kind]}, ${group.count} ${group.count === 1 ? "file" : "files"} (${shown.join(", ")})`;
}

function compactDetail(
  report: BehaviourReport,
  groups: ChangedFileGroup[],
  options: CompactRecordOptions,
): string {
  const catalogue = catalogueCounts(report.catalogueChange);

  const namesCatalogue = groups.some((group) =>
    (group.paths ?? [group.example])
      .slice(0, FILE_LIMIT)
      .includes(CATALOGUE_FILE),
  );

  const changed = groups.map((group) => groupText(group, catalogue));

  return [
    changed.length ? `Changed: ${changed.join("; ")}.` : "",
    !namesCatalogue && catalogue ? `Catalogue: ${catalogue}.` : "",
    acceptanceText(report, options),
  ]
    .filter(Boolean)
    .join(" ");
}

function canShowCompactRecord(
  report: BehaviourReport,
  options: CompactRecordOptions,
): boolean {
  return !(
    options.coverage ||
    options.hasCaution ||
    report.ignoredFileCount ||
    changedBehaviourInput(report) ||
    incompleteRecord(report) ||
    splitGaps(report).pr.length
  );
}

export function compactRecord(
  report: BehaviourReport,
  options: CompactRecordOptions,
): string | undefined {
  if (!canShowCompactRecord(report, options)) return undefined;

  const groups = report.fileGroups ?? [];

  if (!canNameChanges(report, groups) || unexplainedApproval(report, options))
    return undefined;

  const heading =
    report.prDeclaration?.kind === "none"
      ? `${COMPACT_NO_CHANGES} ${noneAgreement(report)}`
      : COMPACT_NO_CHANGES;

  return [
    heading,
    "",
    compactDetail(report, groups, options),
    ...approvalLines(report, options),
  ].join("\n");
}

// #619: agree with "none" only when the evidence shows the tests read at base
// and head are the same set. Name the cause only when capture recorded that
// the head config narrows what it reads; otherwise, as for a capture from an
// older build, say only that the record can't confirm it.
function noneAgreement(report: BehaviourReport): string {
  if (!report.testScopeChanged) return COMPACT_NONE_AGREES;

  return report.testScopeNarrowed
    ? COMPACT_NONE_SCOPE_NARROWED
    : COMPACT_NONE_UNCONFIRMED;
}

export function oneLineRecord(
  report: BehaviourReport,
  options: CompactRecordOptions,
): string | undefined {
  const compact = compactRecord(report, options);

  if (compact) return compact;

  if (
    options.coverage?.hasOutcomes ||
    options.hasCaution ||
    requiresFullRecord(report)
  )
    return undefined;

  const line = oneLineText(
    report.code?.changes.map(({ path }) => path) ?? [],
    options.codeChanges,
  );

  // #614: changed app code whose tests the evidence cannot name says so here
  // too. A comment-only edit changes no behaviour, so it needs no link.
  const commentOnly = new Set(
    options.codeChanges
      ?.filter((change) => change.commentOnly)
      .map(({ path }) => path),
  );

  const codePaths = report.code?.changes.map(({ path }) => path) ?? [];

  const commentOnlyCode =
    codePaths.length > 0 && codePaths.every((path) => commentOnly.has(path));

  const setup = report.code
    ? pathsNeedingSetup(report.code, options.coverage).filter(
        (path) => !commentOnly.has(path),
      )
    : [];

  // ADR 0006, 2026-12-06: the second line names what else changed, says how
  // far the evidence supports "Behaviour change: none", and carries the link.
  const detail = [
    otherChanges(report),
    declarationAgreement(report, commentOnlyCode, setup.length > 0),
    setup.length
      ? setupSentence(options.coverage, ` in ${fileList(setup)}`)
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  return detail ? `${line}\n${detail}` : line;
}

// Names the files beside the app code by kind, only when every one of them is
// CI, docs or BehaviorProof setup and together they account for every
// changed file, ignored paths included. Otherwise the record keeps main's
// single line.
function otherChanges(report: BehaviourReport): string {
  const groups = report.fileGroups ?? [];
  const code = report.code?.changes.length ?? 0;

  if (!code || report.ignoredFileCount || !canNameChanges(report, groups, code))
    return "";

  const catalogue = catalogueCounts(report.catalogueChange);

  return `Changed: ${groups.map((group) => groupText(group, catalogue)).join("; ")}.`;
}

function declarationAgreement(
  report: BehaviourReport,
  commentOnlyCode: boolean,
  unlinked: boolean,
): string {
  if (report.prDeclaration?.kind !== "none") return "";

  // #619: a narrowed or unknown test scope rules out agreement on every
  // short record, with or without changed app code, so say why.
  if (report.testScopeChanged) return noneAgreement(report);

  if (!report.code?.changes.length) return "";

  if (unlinked) return COMPACT_NONE_UNCONFIRMED;

  // Only comments or whitespace changed, so the parsed program is the same,
  // unless capture skipped an ignored path it cannot vouch for. The tests
  // read must still be the same set (#619).
  return commentOnlyCode && !report.ignoredFileCount
    ? noneAgreement(report)
    : "";
}

function requiresFullRecord(report: BehaviourReport): boolean {
  return [
    report.hardFailure,
    report.literalFindings?.length,
    report.reviewRequired,
    report.gaps.length,
    report.changeRecords.length,
    report.hardFailureReasons.length,
    report.unparsed.length,
    report.specChanges?.length,
    report.githubChanges?.length,
    report.e2eFileChanges?.length,
    report.code?.behaviours.length,
    report.code?.scriptReach?.length,
    report.code?.mapChange,
  ].some(Boolean);
}

function canNameChanges(
  report: BehaviourReport,
  groups: ChangedFileGroup[],
  codeFiles = 0,
): boolean {
  return (
    groups.length > 0 &&
    groups.every(({ kind }) => kind !== "other") &&
    groups.reduce((total, group) => total + group.count, codeFiles) ===
      report.changedFileCount
  );
}

function needsRepair(report: BehaviourReport): boolean {
  const blocked = report.hardFailure || report.hardFailureReasons.length > 0;

  const acceptanceOnly =
    acceptanceCount(report.hardFailureReasons) > 0 &&
    report.hardFailureReasons.every(isAcceptanceReason);

  return blocked && !acceptanceOnly;
}

function acceptanceText(
  report: BehaviourReport,
  options: CompactRecordOptions,
): string {
  return acceptanceFailure(report, {
    blocking: options.blocking,
    how: "inline",
  });
}

// #617: the short record may carry the approval box only when the line above
// it names what needs approval, the catalogue change. Review required by gaps
// or unread entries in tests the PR does not change keeps the full record,
// whose details say why.
function unexplainedApproval(
  report: BehaviourReport,
  options: CompactRecordOptions,
): boolean {
  return (
    approvalLines(report, options).length > 0 &&
    (!catalogueCounts(report.catalogueChange) ||
      (report.signOffGaps ?? 0) > 0 ||
      report.unparsed.length > 0)
  );
}

function approvalLines(
  report: BehaviourReport,
  options: CompactRecordOptions,
): string[] {
  return options.blocking && report.reviewRequired && !report.hardFailure
    ? ["", "- [ ] **Approve catalogue changes**"]
    : [];
}

/** The record names this many tests, then counts the rest. */
const NAMED_TESTS = 3;

const TITLE_LIMIT = 120;

type AcceptanceOptions = {
  blocking: boolean;
  /** How to commit the catalogue: inline on the short record, a pointer on the full one. */
  how: "inline" | "details";
};

// A record whose only hard failure is catalogue acceptance shows no caution,
// so this sentence is the only place a reader learns that it failed and why.
// In advisory mode the commit status stays green. The catalogue entry is
// added by committing the regenerated catalogue to the branch, so the
// sentence says "in this PR" when the PR already changes the catalogue file,
// and never "after merge": nothing accepts wording after a merge. Beside
// other failures, accepting the wording clears only the catalogue failure.
export function acceptanceFailure(
  report: BehaviourReport,
  options: AcceptanceOptions,
): string {
  const total = acceptanceCount(report.hardFailureReasons);

  if (!total) return "";

  const also = report.hardFailureReasons.some(
    (reason) => !isAcceptanceReason(reason),
  );

  const inPr = changesCatalogue(report);
  const one = total === 1;

  const missing = `${count(total, "tested behaviour")} ${one ? "is" : "are"} missing from ${inPr ? "this PR's" : "the"} catalogue`;

  const named = namedTests(report.uncatalogued ?? []);

  const clear = `To clear ${also ? "the catalogue failure" : "it"}${options.blocking ? " before approval" : ""}, accept ${one ? "its wording" : "their wordings"}${inPr ? " in this PR" : ""}`;

  const how =
    options.how === "inline"
      ? ": commit the catalogue this run generated."
      : " (how: see the details below).";

  return `This record ${also ? "also " : ""}failed because ${missing}${named ? `: ${named}` : ""}. ${clear}${how}`;
}

// The PR changes the catalogue file when its wording changed or the file is
// among the changed files the record lists, such as an edit to test IDs
// alone. An older capture that lists only an example path is read as far as
// it goes.
function changesCatalogue(report: BehaviourReport): boolean {
  return (
    Boolean(report.catalogueChange) ||
    (report.fileGroups ?? []).some((group) =>
      (group.paths ?? [group.example]).includes(CATALOGUE_FILE),
    )
  );
}

type NamedTest = NonNullable<BehaviourReport["uncatalogued"]>[number];

// A missing test is the test ID the gate captured with it; the assessment is
// never read, so it cannot merge or drop a name. A report.json written before
// that field falls back to the test's path, line and title, so there two
// tests that share all three are named once.
function testIdentity(test: NamedTest): string {
  return test.testId ?? `${test.path}:${test.line}:${test.title}`;
}

// The short form of a test ID that tells two tests apart when their title,
// path and line read the same: the hash a captured ID ends with, or a hash
// of the fallback identity.
function shortId(identity: string): string {
  const hash = /::([0-9a-f]{12})$/i.exec(identity)?.[1];

  return (
    hash ?? createHash("sha256").update(identity).digest("hex").slice(0, 12)
  ).toLowerCase();
}

type Named = { identity: string; test: NamedTest };

// How much a label says: the title and path, then the line, then the short
// test ID.
const LABELS = [
  ({ test }: Named) =>
    `"${markdownText(test.title, TITLE_LIMIT)}" (${fileList([test.path])})`,
  ({ test }: Named) =>
    `"${markdownText(test.title, TITLE_LIMIT)}" (${fileList([`${test.path}:${test.line}`])})`,
  ({ identity, test }: Named) =>
    `"${markdownText(test.title, TITLE_LIMIT)}" (${fileList([`${test.path}:${test.line}`])}, test \`${shortId(identity)}\`)`,
];

// Every test's label, decided together. Labels are compared as a reader
// sees them (displayKey), whatever each one says. Where labels read the
// same, those that say least say more, until no two read the same: so a
// line number never makes the label another file shows, and two different
// tests share a label only if their short IDs match.
function distinctLabels(tests: readonly Named[]): string[] {
  const levels = tests.map(() => 0);

  for (;;) {
    const labels = tests.map((test, index) => LABELS[levels[index]!]!(test));
    const readers = new Map<string, number[]>();

    labels.forEach((label, index) => {
      const key = displayKey(label);
      const same = readers.get(key);

      if (same) same.push(index);
      else readers.set(key, [index]);
    });

    let raised = false;

    for (const same of readers.values()) {
      const least = Math.min(...same.map((index) => levels[index]!));

      if (same.length < 2 || least === LABELS.length - 1) continue;

      for (const index of same)
        if (levels[index] === least) levels[index] = least + 1;

      raised = true;
    }

    if (!raised) return labels;
  }
}

// Each uncatalogued behaviour names the test that proves it. One test behind
// two behaviours is named once, and "and N more" counts tests.
function namedTests(uncatalogued: readonly NamedTest[]): string {
  const tests = new Map<string, Named>();

  for (const test of uncatalogued) {
    const identity = testIdentity(test);

    if (!tests.has(identity)) tests.set(identity, { identity, test });
  }

  if (!tests.size) return "";

  const labels = distinctLabels([...tests.values()]);

  const shown = labels.slice(0, NAMED_TESTS);

  const more = labels.length - shown.length;

  if (more > 0) return `${shown.join(", ")} and ${more} more`;

  return shown.length === 1
    ? shown[0]!
    : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}
