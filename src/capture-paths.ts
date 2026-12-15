import { catalogueEvidence } from "./catalogue-change.js";
import ts from "typescript";
import { posix } from "node:path";
import { isScriptTestPath } from "./script-tests.js";
import { CONFIG_PATH, type BehaviorProofConfig } from "./artifact.js";
import { isFeaturePath } from "./gherkin.js";
import type {
  CaptureArtifact,
  CapturedPathChange,
  CapturedRef,
  CatalogueEntry,
  ChangedFileGroup,
  OverCap,
  TestChange,
  UnparsedTest,
} from "./types.js";
import { scanSwift } from "./xcuitest-scan.js";

// One line of a name-status diff. `from` and `to` differ only for a rename.
export type NameStatusEntry = {
  code: string;
  from: string;
  to: string;
  contentIdentical?: true;
};

type ReadSource = (path: string) => string | undefined;

function printedCode(
  path: string,
  source: string,
  resolvePaths = false,
): string | undefined {
  const kind = /\.[cm]?ts$/i.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS;

  const parsed = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    // Parent links make the printer keep literals as written, so an escaped
    // directive such as "use\x20strict" never matches "use strict".
    true,
    kind,
  );

  // TypeScript keeps parse diagnostics on the node but omits them from its public type.
  if (
    !("parseDiagnostics" in parsed) ||
    !Array.isArray(parsed.parseDiagnostics) ||
    parsed.parseDiagnostics.length
  )
    return undefined;

  const printer = ts.createPrinter({ removeComments: true });

  if (!resolvePaths) return printer.printFile(parsed);

  const transformed = ts.transform<ts.SourceFile>(parsed, [
    (context) => {
      const visit: ts.Visitor = (node) => {
        if (
          (ts.isStringLiteral(node) ||
            ts.isNoSubstitutionTemplateLiteral(node)) &&
          /^\.\.?\//.test(node.text)
        )
          return ts.factory.createStringLiteral(
            posix.join(posix.dirname(path), node.text),
          );

        return ts.visitEachChild(node, visit, context);
      };

      return (file) => ts.visitEachChild(file, visit, context);
    },
  ]);

  try {
    return printer.printFile(transformed.transformed[0]!);
  } finally {
    transformed.dispose();
  }
}

// Comments that bundlers or the JSX transform read, so editing one can change
// the built code. A file with any of them is never comment-only.
const BUILD_COMMENTS =
  /@jsx|webpack[A-Z]|@vite-ignore|[#@]__PURE__|[#@]__NO_SIDE_EFFECTS__|sourceMappingURL|<reference\b/;

function swiftCode(source: string): string | undefined {
  const tokens = scanSwift(source, { interpolation: true });

  // Regexes remain unread. A slash after an operand is division; after an
  // opening delimiter, operator or control keyword it may start a regex.
  if (
    tokens.some(({ text, start }, index) => {
      if (text === "#" && source.startsWith("#/", start)) return true;

      if (text !== "/") return false;
      const previous = tokens[index - 1]?.text;

      return (
        previous === undefined ||
        /^[=+\-!*%<>&|^~?:]+$/.test(previous) ||
        [
          "(",
          "[",
          "{",
          ",",
          "return",
          "throw",
          "case",
          "if",
          "guard",
          "while",
          "in",
        ].includes(previous)
      );
    })
  )
    return undefined;
  const parts: { text: string; end: number; operator: boolean }[] = [];

  for (const token of tokens) {
    const operator = /^[/=+\-!*%<>&|^~?.]+$/.test(token.text);
    const previous = parts.at(-1);

    if (operator && previous?.operator && previous.end === token.start) {
      previous.text += token.text;
      previous.end = token.end;
    } else parts.push({ text: token.text, end: token.end, operator });
  }

  return JSON.stringify(parts.map(({ text }) => text));
}

// Elements whose content is text, so "<!--" inside them is not a comment.
const RAW_TEXT_ELEMENTS =
  /^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript|plaintext)$/i;

// Comments that a browser, a server, a template engine or a build tool
// reads: conditional comments, server-side includes, build and inject
// blocks, Knockout bindings, template tags (Jinja, Django, Liquid,
// Handlebars, ERB, JSP), Thymeleaf blocks, ESI tags and AngularJS
// directives. A comment a browser closes early (`<!-->`, `<!--->`, `--!>`)
// is not read as one either.
const READ_HTML_COMMENTS =
  /^<!--(?:>|->|\s*(?:\[|<!|#|\/?ko\b|(?:end)?build\b|(?:end)?inject\b|esi\b))|sourceMappingURL|--!>|\{%|\{\{|<%|\/\*\/|directive:/i;

// Where a markup tag ends, skipping quoted attribute values.
function tagEnd(source: string, start: number): number {
  let quote: string | undefined;

  for (let index = start + 1; index < source.length; index += 1) {
    const character = source[index];

    if (quote) {
      if (character === quote) quote = undefined;
    } else if (character === '"' || character === "'") quote = character;
    else if (character === ">") return index + 1;
  }

  return -1;
}

// A whole-line comment goes with its line, so adding one on its own line is
// still comment-only. Whitespace can render inside these elements, styles
// and Tailwind classes, so there only the comment itself goes.
const KEEPS_WHITESPACE =
  /<(?:pre|textarea|listing)\b|white-space|whitespace-(?:pre|break-spaces)/i;

function lineAround(
  source: string,
  start: number,
  end: number,
): [number, number] {
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  const newline = source.indexOf("\n", end);
  const lineEnd = newline < 0 ? source.length : newline + 1;

  return /^[ \t]*$/.test(source.slice(lineStart, start)) &&
    /^[ \t\r]*\n?$/.test(source.slice(end, lineEnd))
    ? [lineStart, lineEnd]
    : [start, end];
}

// The markup with its comments removed, or undefined when capture cannot be
// sure a comment is only a comment. Text, tags, attribute values and the
// content of script and style elements stay exactly as written.
function markupWithoutComments(source: string): string | undefined {
  const wholeLines = !KEEPS_WHITESPACE.test(source);
  let output = "";
  let copied = 0;
  let index = 0;

  while ((index = source.indexOf("<", index)) >= 0) {
    if (source.startsWith("<!--", index)) {
      const close = source.indexOf("-->", index + 4);

      if (close < 0) return undefined;
      const end = close + 3;

      if (READ_HTML_COMMENTS.test(source.slice(index, end))) return undefined;

      const [cutStart, cutEnd] = wholeLines
        ? lineAround(source, index, end)
        : [index, end];

      output += source.slice(copied, Math.max(copied, cutStart));
      copied = Math.max(copied, cutEnd);
      index = end;
      continue;
    }

    // A "<" that starts no tag is text.
    if (!/[a-z/!?]/i.test(source[index + 1] ?? "")) {
      index += 1;
      continue;
    }

    const end = tagEnd(source, index);

    if (end < 0) return undefined;
    const name = /^<([a-z][^\s/>]*)/i.exec(source.slice(index, end))?.[1];

    index = end;

    if (name && RAW_TEXT_ELEMENTS.test(name)) {
      const closing = source
        .toLowerCase()
        .indexOf(`</${name.toLowerCase()}`, end);

      if (closing < 0) return undefined;
      index = closing;
    }
  }

  return output + source.slice(copied);
}

function commentOnly(
  path: string,
  base: ReadSource,
  head: ReadSource,
): boolean {
  if (!/\.(?:[cm]?[jt]s|swift|html?)$/i.test(path)) return false;

  try {
    const before = base(path);
    const after = head(path);

    // Same text means only the file mode changed, which is not a comment.
    if (before === undefined || after === undefined || before === after)
      return false;

    if (/\.html?$/i.test(path)) {
      const markup = markupWithoutComments(before);

      return markup !== undefined && markup === markupWithoutComments(after);
    }

    if (/\.swift$/i.test(path)) {
      const code = swiftCode(before);

      return code !== undefined && code === swiftCode(after);
    }

    if (BUILD_COMMENTS.test(before) || BUILD_COMMENTS.test(after)) return false;
    const code = printedCode(path, before);

    return code !== undefined && code === printedCode(path, after);
  } catch {
    return false;
  }
}

// Capture supplies cached reads, each bounded by its per-file byte cap, and no
// entries once the source read cap is passed.
export function markCommentOnly(
  changes: CapturedPathChange[],
  entries: NameStatusEntry[],
  base: ReadSource,
  head: ReadSource,
): CapturedPathChange[] {
  const modified = new Set(
    entries.flatMap(({ code, to }) => (code === "M" ? [to] : [])),
  );

  return changes.map((change) =>
    change.status === "modified" &&
    modified.has(change.path) &&
    commentOnly(change.path, base, head)
      ? { ...change, commentOnly: true }
      : change,
  );
}

// A rename keeps its status only when both sides match; otherwise the side
// that matches is recorded as deleted (the base path) or added (the head
// path). Capture keeps the other path for the record's wording.
export function pathChanges(
  entries: NameStatusEntry[],
  matches: (path: string) => boolean,
): CapturedPathChange[] {
  const changes: CapturedPathChange[] = [];

  for (const { code, from, to } of entries) {
    if (code === "R") {
      if (matches(from) && matches(to))
        changes.push({ path: to, status: "renamed", previousPath: from });
      else if (matches(to))
        changes.push({ path: to, status: "added", previousPath: from });
      else if (matches(from))
        changes.push({ path: from, status: "deleted", movedTo: to });
      continue;
    }

    if (!matches(to)) continue;

    const kind = code === "A" ? "added" : code === "D" ? "deleted" : "modified";

    changes.push({ path: to, status: kind });
  }

  return changes.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}

export function isSourceFile(path: string): boolean {
  return /\.[cm]?[jt]sx?$/.test(path.toLowerCase());
}

export function inE2EDirectory(path: string): boolean {
  return /(?:^|\/)(?:e2e|tests?\/e2e)(?:\/|$)/.test(path.toLowerCase());
}

export function namedLikeTest(path: string): boolean {
  return /(?:^|\/)[^/]+\.(?:e2e|spec|test)\.[cm]?[jt]sx?$/.test(
    path.toLowerCase(),
  );
}

export function isUnittestPath(path: string): boolean {
  return (
    inE2EDirectory(path) && /(?:^|\/)(?:test[^/]*|[^/]*_test)\.py$/i.test(path)
  );
}

export function inUITestDirectory(path: string): boolean {
  return /(?:^|\/)[^/]*UITests\//i.test(path);
}

export function isXcuitestPath(path: string): boolean {
  return (
    /\.swift$/i.test(path) &&
    (/(?:UITests|UITest)\.swift$/i.test(path) || inUITestDirectory(path))
  );
}

// Swift files beside UI tests can contain only support declarations.
export function namedCandidateTest(
  path: string,
  config: BehaviorProofConfig,
): boolean {
  return (
    namedLikeTest(path) || (config.xcuitest && /UITests?\.swift$/i.test(path))
  );
}

// Test code by name or folder, whichever adapter reads it.
export function isTestLikeSource(path: string): boolean {
  return isSourceFile(path) && (namedLikeTest(path) || inE2EDirectory(path));
}

export function isCandidateTest(
  path: string,
  config: BehaviorProofConfig,
): boolean {
  return (
    isTestLikeSource(path) ||
    isStaticTest(path, config) ||
    isScriptTestPath(path, config.scripts)
  );
}

export function isStaticTest(
  path: string,
  config: BehaviorProofConfig,
): boolean {
  return (
    (config.cucumber && isFeaturePath(path)) ||
    (config.unittest && isUnittestPath(path)) ||
    (config.xcuitest && isXcuitestPath(path))
  );
}

// Plain path-prefix matching; add globs only if a consumer needs them.
export function isIgnored(config: BehaviorProofConfig, path: string): boolean {
  return config.ignore.some((prefix) => path.startsWith(prefix));
}

export function isDocumentation(path: string): boolean {
  return (
    path.startsWith("docs/") || /\.mdx?$/i.test(path) || path === "LICENSE"
  );
}

// The `.github/` folder holds the repository's CI workflows, issue forms and
// code owners. None of it is product code.
export function isRepositorySettings(path: string): boolean {
  return path.startsWith(".github/");
}

// Keeps the first `cap` items of a list and, past the cap, names the cut.
export function withinCap<T>(
  items: T[],
  list: OverCap["list"],
  cap: number,
  overCaps: OverCap[],
): T[] {
  if (items.length <= cap) return items;
  overCaps.push({ list, found: items.length, cap });

  return items.slice(0, cap);
}

export const SPEC_DIRECTORY = ".behaviorproof/specs/";
export const CATALOGUE_PATH = ".behaviorproof/catalogue.json";

// The one place that decides what production code is, following the
// glossary entry. Everything a pull request changes is production code
// unless it is a candidate test file, an E2E test or support file, a
// BehaviorProof file, under an ignore prefix of the head config,
// documentation, or under `.github/`.
export function isProductionCode(
  headConfig: BehaviorProofConfig,
  isE2EFile: (path: string) => boolean,
  path: string,
): boolean {
  return !(
    isCandidateTest(path, headConfig) ||
    path.startsWith(".behaviorproof/") ||
    isIgnored(headConfig, path) ||
    isDocumentation(path) ||
    isRepositorySettings(path) ||
    isE2EFile(path)
  );
}

type FileGroupScope = {
  config: BehaviorProofConfig;
  baseConfig: BehaviorProofConfig;
  isE2EFile: (path: string) => boolean;
};

function changedFilePaths(entries: readonly NameStatusEntry[]): string[] {
  return [...new Set(entries.flatMap(({ from, to }) => [from, to]))];
}

// Capture reads committed setup even when an ignore prefix covers it.
function outsideRecordScope(
  config: BehaviorProofConfig,
  path: string,
): boolean {
  return (
    isIgnored(config, path) &&
    path !== CONFIG_PATH &&
    path !== CATALOGUE_PATH &&
    !(path.startsWith(SPEC_DIRECTORY) && path.endsWith(".md"))
  );
}

export function countIgnoredFileEntries(
  entries: readonly NameStatusEntry[],
  config: BehaviorProofConfig,
): number {
  return changedFilePaths(entries).filter((path) =>
    outsideRecordScope(config, path),
  ).length;
}

function isConfiguredE2EFile(path: string, scope: FileGroupScope): boolean {
  return (
    scope.isE2EFile(path) ||
    (inE2EDirectory(path) && !isDocumentation(path)) ||
    [scope.config, scope.baseConfig].some(
      (config) =>
        isStaticTest(path, config) || isScriptTestPath(path, config.scripts),
    )
  );
}

// Changed spec files, then changed `.github/` files, each cut to its cap. A
// test, an E2E file or an ignored path under `.github/` keeps its own place
// in the record; capture names the rest on one quiet line.
export function changedFileFields(
  changed: {
    entries: NameStatusEntry[];
    ignoredFileCount: number;
    testChanges: readonly TestChange[];
    unread: readonly UnparsedTest[];
  },
  head: FileGroupScope,
  caps: { specChanges: number; githubChanges: number },
  overCaps: OverCap[],
) {
  const { entries, ignoredFileCount } = changed;

  const listed = (matches: (path: string) => boolean) =>
    pathChanges(entries, matches).map(({ path, status }) => ({ path, status }));

  const githubChanges = withinCap(
    listed(
      (path) =>
        isRepositorySettings(path) &&
        !isCandidateTest(path, head.config) &&
        !isIgnored(head.config, path) &&
        !head.isE2EFile(path),
    ),
    "githubChanges",
    caps.githubChanges,
    overCaps,
  );

  const specChanges = withinCap(
    listed((path) => path.startsWith(SPEC_DIRECTORY)),
    "specChanges",
    caps.specChanges,
    overCaps,
  );

  const fileGroups = entries.some(({ code }) => code === "R")
    ? []
    : changedFileGroups(entries, head);

  const readPaths = changedFilePaths(entries).filter(
    (path) => !outsideRecordScope(head.config, path),
  );

  const representedPaths = new Set(
    changed.testChanges.flatMap(({ path, previousPath }) => [
      path,
      previousPath,
    ]),
  );

  const unreadPaths = new Set(
    changed.unread.filter(({ changed }) => changed).map(({ path }) => path),
  );

  // An unread entry at the destination already represents the rename.
  for (const { from, to } of entries)
    if (unreadPaths.has(to)) {
      representedPaths.add(from);
      representedPaths.add(to);
    }

  const e2eFileChanges = readPaths
    .filter(
      (path) => !representedPaths.has(path) && isConfiguredE2EFile(path, head),
    )
    .sort();

  return {
    // With no Git changes, keep the existing byte-identical capture shape.
    ...(entries.length || ignoredFileCount
      ? { changedFileCount: readPaths.length }
      : {}),
    ...(e2eFileChanges.length ? { e2eFileChanges } : {}),
    ...(ignoredFileCount ? { ignoredFileCount: ignoredFileCount } : {}),
    ...(fileGroups.length ? { fileGroups } : {}),
    ...(specChanges.length ? { specChanges } : {}),
    ...(githubChanges.length ? { githubChanges } : {}),
  };
}

// A moved script may adjust relative imports and output paths to the new directory.
export function scriptMoveOnly(
  before: { path: string; source: string },
  after: { path: string; source: string },
): boolean {
  if (BUILD_COMMENTS.test(before.source) || BUILD_COMMENTS.test(after.source))
    return false;
  const code = printedCode(before.path, before.source, true);

  return (
    code !== undefined && code === printedCode(after.path, after.source, true)
  );
}

const TITLE_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "after",
  "are",
  "as",
  "at",
  "be",
  "by",
  "for",
  "from",
  "in",
  "is",
  "it",
  "of",
  "on",
  "the",
  "then",
  "to",
  "user",
  "when",
  "with",
]);

function significantWords(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((word) => word.length > 2 && !TITLE_STOP_WORDS.has(word)),
  );
}

// Two titles describe one evolving test only when they share most of their
// meaning: at least two significant words and at least half of the shorter
// title. One shared generic word ("session") must never pair strangers.
export function titlesOverlap(before: string, after: string): boolean {
  const beforeWords = significantWords(before);
  const afterWords = significantWords(after);
  const shared = [...afterWords].filter((word) => beforeWords.has(word)).length;
  const shorter = Math.min(beforeWords.size, afterWords.size);

  return shared >= 2 && shorter > 0 && shared / shorter >= 0.5;
}

// Reads a NUL-separated raw or name-status diff between the exact refs, so a path
// with unusual characters arrives exactly as committed rather than in Git's
// quoted form. Nothing is checked out or run.
// A listing cut short ends at the last whole entry.
export function nameStatusEntries(fields: string[]): NameStatusEntry[] {
  const entries: NameStatusEntry[] = [];

  for (let index = 0; index < fields.length; ) {
    const raw = /^:\d+ \d+ (\S+) (\S+) ([A-Z]\d*)$/.exec(fields[index] ?? "");
    const code = (raw?.[3] ?? fields[index])?.[0];

    if (!code) break;

    if (code === "R") {
      if (index + 2 >= fields.length) break;
      entries.push({
        code,
        from: fields[index + 1]!,
        to: fields[index + 2]!,
        ...(raw && raw[1] === raw[2]
          ? { contentIdentical: true as const }
          : {}),
      });
      index += 3;
    } else {
      if (index + 1 >= fields.length) break;
      const path = fields[index + 1]!;
      entries.push({ code, from: path, to: path });
      index += 2;
    }
  }

  return entries;
}

// The committed reach map travels with the facts, because the trusted report
// step never reads the pull request's config. The base map is carried only so
// the record can name a change to it.
export function reachField(config: BehaviorProofConfig) {
  return Object.keys(config.reach).length ? { reach: config.reach } : {};
}

export type FileProblem = { bytes: number } | { reason: string };

type ChangedEvidence = Pick<CapturedRef, "tests"> & {
  catalogue: CatalogueEntry[];
  unparsed: UnparsedTest[];
  unread: (path: string) => boolean;
  incomplete?: (path: string) => boolean;
  problem: (path: string, cached: true) => FileProblem | undefined;
};

export function changedEvidenceFields(
  entries: NameStatusEntry[],
  base: ChangedEvidence,
  head: ChangedEvidence,
  options: {
    baseConfig: BehaviorProofConfig;
    headConfig: BehaviorProofConfig;
    isE2EFile: (path: string) => boolean;
    unread: UnparsedTest[];
  },
): Pick<
  CaptureArtifact,
  | "changedEvidenceUnread"
  | "changedEvidenceIncomplete"
  | "changedE2EFile"
  | "catalogueEvidence"
  | "narrowedTestScope"
> {
  const { baseConfig, headConfig, isE2EFile } = options;
  const paths = new Set(entries.flatMap(({ from, to }) => [from, to]));

  const visible = new Set(
    [...paths].filter((path) => !isIgnored(headConfig, path)),
  );

  const unread = [...base.unparsed, ...head.unparsed, ...options.unread].some(
    ({ path }) => visible.has(path),
  );

  const changedE2E = [...visible].some(
    (path) =>
      inE2EDirectory(path) ||
      isE2EFile(path) ||
      [baseConfig, headConfig].some(
        (config) =>
          isStaticTest(path, config) ||
          (config.cucumber && isFeaturePath(path)) ||
          isScriptTestPath(path, config.scripts),
      ),
  );

  const catalogue = catalogueEvidence(base, head, paths);

  const incompleteAt = (ref: ChangedEvidence, path: string) =>
    ref.unread(path) ||
    ref.incomplete?.(path) ||
    ref.problem(path, true) !== undefined;

  const incomplete = entries.some(
    ({ code, from, to }) =>
      (code !== "A" && visible.has(from) && incompleteAt(base, from)) ||
      (code !== "D" && visible.has(to) && incompleteAt(head, to)),
  );

  return {
    ...(unread ? { changedEvidenceUnread: true } : {}),
    ...(incomplete ? { changedEvidenceIncomplete: true } : {}),
    changedE2EFile: changedE2E,
    ...narrowedScopeField(baseConfig, headConfig),
    ...(base.catalogue.length || head.catalogue.length
      ? { catalogueEvidence: catalogue }
      : {}),
  };
}

export function unparsedAtHead(
  unparsed: UnparsedTest[],
  tests: {
    brokenFiles: ReadonlySet<string>;
    noTestFiles: UnparsedTest[];
    changedUnread: ReadonlySet<UnparsedTest>;
  },
): UnparsedTest[] {
  return [
    ...unparsed.map((entry) =>
      tests.brokenFiles.has(entry.path) || tests.changedUnread.has(entry)
        ? { ...entry, changed: true as const, inSuite: true as const }
        : entry,
    ),
    ...tests.noTestFiles,
  ];
}

function narrowedScopeField(
  base: BehaviorProofConfig,
  head: BehaviorProofConfig,
) {
  const narrowed =
    (["cucumber", "unittest", "xcuitest"] as const).some(
      (key) => base[key] && !head[key],
    ) ||
    base.scripts.some((path) => !head.scripts.includes(path)) ||
    base.playwrightImports.some(
      (name) => !head.playwrightImports.includes(name),
    ) ||
    head.ignore.some((path) => !isIgnored(base, path));

  return narrowed ? { narrowedTestScope: true as const } : {};
}

function changedFileKind(path: string): ChangedFileGroup["kind"] | undefined {
  if (path.startsWith(SPEC_DIRECTORY)) return undefined;

  if (path.startsWith(".behaviorproof/")) return "setup";

  if (isRepositorySettings(path)) return "ci";

  return isDocumentation(path) ? "docs" : "other";
}

function changedFileGroups(
  entries: NameStatusEntry[],
  head: FileGroupScope,
): ChangedFileGroup[] {
  const groups = new Map<ChangedFileGroup["kind"], string[]>();

  for (const path of changedFilePaths(entries).sort()) {
    const kind = changedFileKind(path);

    if (
      !kind ||
      isProductionCode(head.config, head.isE2EFile, path) ||
      outsideRecordScope(head.config, path) ||
      isConfiguredE2EFile(path, head)
    )
      continue;
    const current = groups.get(kind);

    if (current) current.push(path);
    else groups.set(kind, [path]);
  }

  return (["setup", "ci", "docs", "other"] as const).flatMap((kind) => {
    const paths = groups.get(kind);

    return paths
      ? [{ kind, count: paths.length, example: paths[0]!, paths }]
      : [];
  });
}
