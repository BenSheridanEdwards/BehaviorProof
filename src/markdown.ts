// Shared Markdown escaping, so report, inventory and compare render text
// identically. markdownText escapes syntax outside code spans and keeps one line;
// inlineCode makes a value safe inside backticks but leaves `|` alone;
// report.ts wraps it as tableSafeCode for table cells. It also holds the
// one-line record's fixed sentences, beside the file list they use.

import { plain } from "./english.js";
import type { CapturedPathChange, PathChange, ChangeRecord } from "./types.js";
import type { DescriptionState } from "./unread-evidence.js";

export const FILE_LIMIT = 10;

// A delimiter may follow a backtick when an odd run of backslashes escaped it.
const CODE_SPAN =
  /(?:(?<!`)|(?<=(?<!\\)\\(?:\\\\)*`))(?<!(?<!\\)\\(?:\\\\)*)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;

// Back up at most this far to end on a whole word.
const WORD_WINDOW = 20;

// Keep the closing delimiter when the cut is inside a code span.
// Otherwise end on a whole word when a space is within WORD_WINDOW characters.
export function truncateMarkdown(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const end = limit - 1;
  let lastCodeSpanEnd = 0;

  for (const match of value.matchAll(CODE_SPAN)) {
    const spanEnd = match.index + match[0].length;

    if (spanEnd <= end) {
      lastCodeSpanEnd = spanEnd;
    }

    if (match.index >= end || spanEnd <= end) continue;
    const delimiter = match[1]!;
    const codeEnd = end - delimiter.length;

    return codeEnd >= match.index + delimiter.length
      ? `${value.slice(0, codeEnd)}…${delimiter}`
      : `${value.slice(0, match.index)}…`;
  }

  const floor = Math.max(end - WORD_WINDOW, lastCodeSpanEnd);
  let cut = end;

  if (value[end] !== " ") {
    const space = value.lastIndexOf(" ", end - 1);

    cut = space > 0 && space >= floor ? space : end;
  }

  const head = value.slice(0, cut).trimEnd();

  return `${head || value.slice(0, end)}…`;
}

// A stray backtick must not pair with a backtick in another quote.
export function truncateMarkdownQuote(value: string, limit: number): string {
  let result = "";
  let end = 0;

  for (const match of value.matchAll(CODE_SPAN)) {
    result += value.slice(end, match.index).replaceAll("`", "'");
    result += match[0];
    end = match.index + match[0].length;
  }

  return truncateMarkdown(
    result + value.slice(end).replaceAll("`", "'"),
    limit,
  );
}

// The "&" that starts a character reference, such as "&amp;", "&#38;" or
// "&#x26;". GitHub would show what the reference stands for, so the record
// escapes that "&" and shows the text as the test wrote it. Any other "&"
// shows as written already, so it stays as it is.
const REFERENCE_START =
  /&(?=(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});)/g;

const escapeReferences = (text: string) => text.replace(REFERENCE_START, "\\&");

const REFERENCE_AT =
  /&(?=(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{0,31});)/y;

/** Whether the "&" at this index starts a character reference, which prose escapes. */
export function startsCharacterReference(text: string, index: number): boolean {
  REFERENCE_AT.lastIndex = index;

  return REFERENCE_AT.test(text);
}

function escapeProse(part: string): string {
  return escapeReferences(
    part.replace(/\\`|[\\`*_[\]<>|]/g, (token) =>
      token.length === 1 ? `\\${token}` : token,
    ),
  );
}

// Code spans already quote their contents. Used outside table cells.
export function markdownTextWithCode(value: string, limit = 1200): string {
  return markdownText(value, limit);
}

// A backtick outside every code span of the whole text, unless a backslash
// comes right before it: prose keeps that pair as written, cut or not.
const STRAY_BACKTICK = /(?<!\\)`/g;

// Stands in for a stray backtick while the text is cut, so the cut cannot
// pair it into a span the whole text does not have: the first private-use
// character the text does not contain.
function strayMark(text: string): string {
  for (let code = 0xe000; code <= 0xf8ff; code++) {
    const mark = String.fromCharCode(code);

    if (!text.includes(mark)) return mark;
  }

  return "";
}

function maskStrays(text: string, mark: string): string {
  let result = "";
  let end = 0;

  for (const match of text.matchAll(CODE_SPAN)) {
    result += text.slice(end, match.index).replace(STRAY_BACKTICK, mark);
    result += match[0];
    end = match.index + match[0].length;
  }

  return result + text.slice(end).replace(STRAY_BACKTICK, mark);
}

// Where a caution line is cut.
export const CAUTION_LINE_LIMIT = 400;

export function markdownText(
  value: string,
  limit = CAUTION_LINE_LIMIT,
): string {
  const whole = value.replace(/\s+/g, " ").trim();
  const mark = whole.length > limit ? strayMark(whole) : "";

  // A text holding every private-use character cannot be masked, so its cut
  // is all prose.
  if (whole.length > limit && !mark)
    return escapeReferences(
      truncateMarkdown(whole, limit).replace(/[\\`*_[\]<>|]/g, "\\$&"),
    );

  // Cut as main does, on a whole word, closing a span the cut splits.
  const text =
    whole.length > limit
      ? truncateMarkdown(maskStrays(whole, mark), limit)
      : whole;

  let result = "";
  let end = 0;

  for (const match of text.matchAll(CODE_SPAN)) {
    result += escapeProse(text.slice(end, match.index)) + match[0];
    end = match.index + match[0].length;
  }

  result += escapeProse(text.slice(end));

  return mark ? result.replaceAll(mark, "\\`") : result;
}

// What a reader sees of one line of inline Markdown that markdownText and
// fileList write, as a key: two lines share it exactly when they read the
// same once rendered. Outside code, a backslash before ASCII punctuation
// shows that character; markdownText escapes every character reference, so
// none is left to decode. Code shows its text as written, and stays apart
// from prose, because a reader sees it set apart. White space collapses.
export function displayKey(markdown: string): string {
  const parts: { code: boolean; text: string }[] = [];
  let index = 0;

  const add = (code: boolean, text: string) => {
    const last = parts.at(-1);

    if (last && !last.code && !code) last.text += text;
    else parts.push({ code, text });
  };

  while (index < markdown.length) {
    const escaped = matchAt(ESCAPED, markdown, index);
    const run = matchAt(BACKTICKS, markdown, index)?.[0];
    const span = run && codeSpan(markdown, index, run.length);

    if (escaped) add(false, escaped[1]!);
    else if (span) add(true, span.text);
    else add(false, run ?? markdown[index]!);

    index = escaped ? index + 2 : span ? span.end : index + (run?.length ?? 1);
  }

  return JSON.stringify(
    parts.map(({ code, text }) => [code, text.replace(/\s+/g, " ")]),
  );
}

// A backslash before ASCII punctuation, and a run of backticks, each matched
// where the scan stands.
const ESCAPED = /\\([!-/:-@[-`{-~])/y;

const BACKTICKS = /`+/y;

function matchAt(
  pattern: RegExp,
  text: string,
  index: number,
): RegExpExecArray | null {
  pattern.lastIndex = index;

  return pattern.exec(text);
}

// The code span that opens with this run of backticks: closed by the next
// run of the same length. Its text drops one space at each end when it has
// one at both and is not all spaces.
function codeSpan(
  markdown: string,
  index: number,
  length: number,
): { text: string; end: number } | undefined {
  const close = new RegExp(`(?<!\`)\`{${length}}(?!\`)`, "g");
  const found = matchAt(close, markdown, index + length);

  if (!found) return undefined;

  const text = markdown.slice(index + length, found.index);

  return {
    text: /^ .*[^ ].* $/s.test(text) ? text.slice(1, -1) : text,
    end: found.index + length,
  };
}

// Only the report header can supply controls to the approval workflow.
export function recordContent(value: string): string {
  return value
    .replace(
      /<!(?=-- behaviorproof-(?:report|hard-failure|waiting|report-page:[0-9]+) -->)/g,
      "<\u200b!",
    )
    .replace(
      /<!(?=-- behaviorproof-(?:sha:[0-9a-f]{40}|digest:[0-9a-f]{12}) -->)/gi,
      "<\u200b!",
    );
}

export function inlineCode(value: string): string {
  return value.replace(/\s+/g, " ").trim().replaceAll("`", "'");
}

// The record keeps "renamed" for a retitled test; a moved file reads "moved".
export function fileStatus(status: PathChange["status"]): string {
  return status === "renamed" ? "moved" : status;
}

function fileLabel(path: string, change?: CapturedPathChange): string {
  const code = (value: string) =>
    `\`${inlineCode(value).replaceAll("|", "\\|")}\``;

  const label = code(path);

  if (change?.movedTo) return `${label} (moved to ${code(change.movedTo)})`;

  if (change?.previousPath)
    return `${label} (moved from ${code(change.previousPath)})`;

  return change && change.status !== "modified"
    ? `${label} (${fileStatus(change.status)})`
    : label;
}

// Every path is in report.json, whatever this comment's budget allows.
export function fileList(
  paths: string[],
  changes: CapturedPathChange[] = [],
  // Behaviour lists name only moves; added/deleted labels stay on the unmapped line.
  labels: "all" | "moves" = "all",
): string {
  const byPath = new Map<string, CapturedPathChange>();

  for (const change of changes) {
    const known = byPath.get(change.path);

    if (!known || (!known.movedTo && !known.previousPath))
      byPath.set(change.path, change);
  }

  const shown = paths.slice(0, FILE_LIMIT).map((path) => {
    const change = byPath.get(path);

    return fileLabel(
      path,
      labels === "all" || change?.movedTo || change?.previousPath
        ? change
        : undefined,
    );
  });

  if (paths.length > FILE_LIMIT)
    shown.push(`…and ${paths.length - FILE_LIMIT} more in \`report.json\``);

  return shown.join(", ");
}

// The one-line record (.agents/ARCHITECTURE.md, "The one-line record"):
// ADR 0006 fixes these sentences; the code-only line also names files.
const ONE_LINE_NO_CHANGES = "No production code or E2E changes.";
const ONE_LINE_CODE_ONLY = "Production code changed; no E2E proof changed.";

const ONE_LINE_COMMENT_ONLY =
  "Only comments or whitespace changed in production code; no E2E proof changed.";

/** The one-line record's visible line for these changed production paths. */
export function oneLineText(
  paths: string[],
  changes: CapturedPathChange[] = [],
): string {
  const moved = changes.filter(
    (change) => change.movedTo || change.previousPath,
  );

  const byPath = new Map(changes.map((change) => [change.path, change]));

  const sentence = paths.every((path) => byPath.get(path)?.commentOnly)
    ? ONE_LINE_COMMENT_ONLY
    : ONE_LINE_CODE_ONLY;

  return paths.length
    ? `${sentence} ${fileList(paths, moved)}.`
    : ONE_LINE_NO_CHANGES;
}

export const COMPACT_NO_CHANGES = ONE_LINE_NO_CHANGES;

export const COMPACT_NONE_AGREES =
  'This matches the PR\'s "Behaviour change: none".';

// #619: said instead of agreeing with "none" when capture records that the
// head config reads fewer tests than the base config (`narrowedTestScope`).
export const COMPACT_NONE_SCOPE_NARROWED =
  "The setup change narrows which tests BehaviorProof reads, so the record can't confirm the PR's \"Behaviour change: none\".";

// Ben's 6 Dec 2026 wording (North Star change 4): said wherever the evidence
// cannot tell which tests cover changed app code, the one-line record too.
export const REACH_SETUP_SENTENCE =
  "BehaviorProof can't yet link app code to the tests that cover it in this repository. [How to link app code to its tests](https://github.com/BenSheridanEdwards/BehaviorProof#reach-map)";

// Said in a code-only one-line record when the PR declares "Behaviour change:
// none" but the evidence cannot link the changed app code to its tests.
export const COMPACT_NONE_UNCONFIRMED =
  "The evidence can't confirm the PR's \"Behaviour change: none\".";

// The code-only record's second line opens with one of these (ADR 0006,
// 2026-12-06 amendment): what else changed, the declaration, or the setup link.
const CODE_DETAIL_OPENINGS = [
  "Changed: ",
  COMPACT_NONE_AGREES,
  COMPACT_NONE_SCOPE_NARROWED,
  COMPACT_NONE_UNCONFIRMED,
  REACH_SETUP_SENTENCE,
  // report-code.ts incompleteRecordingSentence, said in its place.
  "The recording of the test run is incomplete",
];

/** True when a record's visible content is exactly one of the one-line records. */
export function isOneLineRecord(record: string): boolean {
  const [first = "", detail, ...rest] = record.split("\n");

  const content =
    detail !== undefined &&
    rest.length === 0 &&
    CODE_DETAIL_OPENINGS.some((opening) => detail.startsWith(opening))
      ? first
      : record;

  return (
    ((content.startsWith(COMPACT_NO_CHANGES) ||
      content.startsWith(
        "No behaviour change. No app code or E2E tests changed.",
      )) &&
      content.split("\n").filter(Boolean).length <= 3) ||
    [ONE_LINE_CODE_ONLY, ONE_LINE_COMMENT_ONLY].some(
      (sentence) =>
        content === sentence ||
        (content.startsWith(`${sentence} \``) &&
          /^.+`(?: \(moved (?:to|from) `.+`\))?\.$/.test(content)),
    )
  );
}

// Quoted declarations keep their code spans unescaped, in the caution and in
// the declared gaps. A declaration cut at the 400-character cap reads as prose.
export function declarationText(text: string): string {
  return /^(PR-d|D)eclared behaviour “/.test(text)
    ? markdownTextWithCode(text, CAUTION_LINE_LIMIT)
    : markdownText(text);
}

export function cautionLine(reason: string): string {
  return `> - ${declarationText(reason)}`;
}

export function testLanguage(path: string): string {
  return path.toLowerCase().endsWith(".swift")
    ? "swift"
    : path.endsWith(".py")
      ? "python"
      : path.endsWith(".feature")
        ? "gherkin"
        : "ts";
}

export const statementLine = (text: string, path = "") =>
  markdownTextWithCode(plain(text), /\.(?:py|swift)$/i.test(path) ? 800 : 400);

// Bold the Given/When/Then connectives so the statement scans as a sentence.
export function emphasise(
  statementText: string,
  path = "",
  limit?: number,
): string {
  return (
    limit === undefined
      ? statementLine(statementText, path)
      : markdownText(plain(statementText), limit)
  )
    .replace(/^Given /, "**Given** ")
    .replace(/, when /, ", **when** ")
    .replace(/, then /, ", **then** ");
}

// The badge on a changed entry: whether the PR description declares it, or
// that the record could not read the description (#605).
// With no description given, a change has no badge: there was nothing to
// declare it in.
export function declarationBadge(
  declared: boolean,
  description: DescriptionState,
): string {
  if (declared) return "declared";

  if (description === "not given") return "";

  return description === "unread" ? "declaration unread" : "**undeclared**";
}

export function supportFileLine(
  record: ChangeRecord,
  description: DescriptionState = "read",
): string {
  const path = inlineCode(record.path).replaceAll("|", "\\|");
  const badge = declarationBadge(record.declared, description);

  return /\.(?:py|swift)$/i.test(record.path) &&
    record.title === "Shared code in this test file changed"
    ? `- \`${path}\``
    : `- \`${path}\` (${fileStatus(record.status)})${badge ? ` · ${badge}` : ""}`;
}

export function cappedDetailLines<T>(
  entries: T[],
  line: (entry: T) => string,
): string[] {
  return [
    ...entries.slice(0, 12).map(line),
    ...(entries.length > 12
      ? [`  - …and ${entries.length - 12} more in \`report.json\`.`]
      : []),
  ];
}
