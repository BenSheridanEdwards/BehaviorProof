import { emphasise, inlineCode, markdownText } from "./markdown.js";
import { renderSource } from "./report-source.js";
import { lostEdgeTail } from "./report-wording.js";
import { scriptFileLink, scriptStatement } from "./script-record.js";
import type { ChangeRecord, ProvedNothing } from "./types.js";

// inlineCode, plus `|` escaped so the value cannot split a table cell.
export const tableSafeCode = (value: string) =>
  inlineCode(value).replaceAll("|", "\\|");

export function location(record: ChangeRecord): string {
  return record.line ? `${record.path}:${record.line}` : record.path;
}

export function provenance(
  record: ChangeRecord,
  extra = "",
  ref?: string,
  linked = true,
): string {
  return `  <sub>${record.testKind === "script" && linked ? scriptFileLink(record, ref) : `\`${tableSafeCode(location(record))}\``} — "${markdownText(record.title, 140)}"${extra}</sub>`;
}

// A deleted test's file and line are the base's (#678), so its link names
// the base commit. With none known, it names the place without a link
// rather than point at a file the head may not have.
function deletedProvenance(
  record: ChangeRecord,
  extra: string,
  baseRef: string | undefined,
): string {
  return provenance(record, extra, baseRef, baseRef !== undefined);
}

// The accepted wording a deleted test proved, or its title without one.
function deletedStatement(record: ChangeRecord): string {
  return record.was
    ? emphasise(
        scriptStatement(record, record.was.statement),
        record.path,
        record.testKind === "script" ? 1400 : undefined,
      ).replace(/^\*\*Given\*\*/, "**given**")
    : `**${markdownText(record.title, 140)}**`;
}

export function renderUnpinned(
  record: ChangeRecord,
  shown: Set<ChangeRecord>,
  baseRef?: string,
): string {
  const replacement = record.waitsFor
    ? ` · “${markdownText(record.waitsFor.title, 140)}” still waits for results`
    : record.replacementFound === true
      ? " · a same-titled test still exists"
      : " · no replacement test found";

  return `- The suite no longer proves: ${deletedStatement(record)}\n${deletedProvenance(record, replacement + lostEdgeTail(record), baseRef)}${renderSource(record, shown)}`;
}

/**
 * A deleted test as the record reads it: once, or once per accepted entry
 * when it was in several, each with that entry's wording and proof (#678).
 * Each entry shows the test's source when the test's record does.
 */
export function perEntry(
  record: ChangeRecord,
  shown: Set<ChangeRecord>,
): ChangeRecord[] {
  const { acceptedEntries, ...rest } = record;

  if (!acceptedEntries) return [record];

  return acceptedEntries.map(({ statement, stillProvenBy, waitsFor }) => {
    const one: ChangeRecord = {
      ...rest,
      was: { statement, source: "catalogue" },
      ...(stillProvenBy ? { stillProvenBy } : {}),
      ...(waitsFor ? { waitsFor } : {}),
    };

    if (shown.has(record)) shown.add(one);

    return one;
  });
}

// The evidence a deleted test lacked at base, stated without guessing why
// (#678).
const MISSING_PROOF: Record<ProvedNothing, string> = {
  skipped: "it was skipped at base",
  "skip-unknown": "its skip state at base could not be read",
  "failure-guards": "it only had failure guards, no checked result",
  "uncalled-exports": "its checks read exported functions it never called",
  "no-action": "it never acted as the user",
  "no-check": "it never checked a result",
  "no-action-or-check": "it never acted as the user or checked a result",
};

// A deleted test that could not prove at base (#620, #678), so no proof went
// with it.
export function renderProvedNothing(
  record: ChangeRecord,
  shown: Set<ChangeRecord>,
  baseRef?: string,
): string {
  const missing = MISSING_PROOF[record.provedNothing!];

  return `- Proved nothing before it was deleted: ${deletedStatement(record)}\n${deletedProvenance(record, ` · deleted · ${missing}`, baseRef)}${renderSource(record, shown)}`;
}

// A deleted test whose accepted entry another head test still proves (#605):
// the behaviour stays pinned, so the entry names the test that pins it.
export function renderStillPinned(
  record: ChangeRecord,
  shown: Set<ChangeRecord>,
  baseRef?: string,
): string {
  const by = record.stillProvenBy!;

  return `- Still pinned by “${markdownText(by.title, 140)}”: ${deletedStatement(record)}\n${deletedProvenance(record, ` · deleted${lostEdgeTail(record)}`, baseRef)}${renderSource(record, shown)}`;
}
