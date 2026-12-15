import ts from "typescript";
import { parse, firstSyntaxError } from "./extract-source.js";
import { classifyCall } from "./extract.js";
import { MAX_TEXT } from "./artifact.js";
import { swiftHelperResolver } from "./xcuitest-helpers.js";
import {
  extractTests,
  unreadCallRange,
  UNTITLED_TEST,
  type ResolvedModule,
} from "./extract.js";
import { isFeaturePath, readFeature } from "./gherkin.js";
import { readXcuitest } from "./xcuitest.js";
import { readUnittest } from "./unittest.js";
import {
  isDocumentation,
  pathChanges,
  nameStatusEntries,
  type NameStatusEntry,
} from "./capture-paths.js";
import type {
  TestFact,
  TestChange,
  CdcScenario,
  UnparsedTest,
} from "./types.js";

export function pythonModuleResolver(list: () => ReadonlySet<string>) {
  const located = new Map<string, boolean>();
  let paths: ReadonlySet<string> | undefined;

  return (fromPath: string) =>
    (module: string): boolean => {
      const directory = fromPath.split("/").slice(0, -1);
      const key = `${directory.join("/")}\0${module}`;

      if (!located.has(key)) {
        paths ??= list();
        const parts = module.split(".");
        let found = false;

        for (let level = directory.length; level >= 0; level -= 1) {
          const path = [...directory.slice(0, level), ...parts].join("/");

          if (paths.has(`${path}.py`) || paths.has(`${path}/__init__.py`)) {
            found = true;
            break;
          }
        }

        located.set(key, found);
      }

      return located.get(key)!;
    };
}

export function nativeHelperResolver(
  list: () => ReadonlySet<string>,
  read: (path: string) => string | undefined,
) {
  let paths: ReadonlySet<string> | undefined;
  const tracked = () => (paths ??= list());
  const python = pythonModuleResolver(tracked);
  const swift = swiftHelperResolver(tracked, read);

  return (path: string) => ({ python: python(path), swift: swift(path) });
}

export function readStaticTests(
  path: string,
  source: string,
  maxItems: number,
  local?: {
    python: (module: string) => boolean;
    swift: (name: string) => boolean;
  },
) {
  return isFeaturePath(path)
    ? readFeature(path, source, maxItems)
    : {
        ...(path.toLowerCase().endsWith(".swift")
          ? readXcuitest(path, source, maxItems, local?.swift)
          : readUnittest(path, source, maxItems, local?.python)),
        cdc: [],
      };
}

type SourceOptions = {
  staticFile: boolean;
  maxItems: number;
  local: ReturnType<ReturnType<typeof nativeHelperResolver>>;
  browserImports: string[];
  resolve: (
    onLocated: (path: string) => void,
  ) => (specifier: string) => ResolvedModule | undefined;
  onLocated: (path: string) => void;
};

export function readTestSource(
  path: string,
  source: string,
  options: SourceOptions,
) {
  const resolve = options.resolve(options.onLocated);

  return options.staticFile
    ? {
        ...readStaticTests(path, source, options.maxItems, options.local),
        emptyLoop: undefined,
        plainTests: undefined,
      }
    : {
        ...extractTests(path, source, {
          browserImports: options.browserImports,
          resolve,
        }),
        cdc: [],
        tooManySteps: [],
      };
}

export function noteNativeRead(
  support: Map<string, NativeSupport>,
  unread: Set<string>,
  path: string,
  extracted: { parses: boolean } & NativeSupport,
): void {
  const { supportHash, supportUnits } = extracted;

  if (supportHash || supportUnits)
    support.set(path, { supportHash, supportUnits });

  if (!extracted.parses) unread.add(path);
}

type SupportMap = ReadonlyMap<string, NativeSupport>;

type StaticFiles = {
  native: boolean;
  feature: boolean;
  before: TestFact[];
  after: TestFact[];
  unread: boolean;
  nativeSupport: [SupportMap, SupportMap];
};

function addedNativeTests(files: StaticFiles): boolean {
  return (
    files.native &&
    !files.unread &&
    files.after.length > 0 &&
    !files.before.length
  );
}

export function supportFileChanges(
  entry: NameStatusEntry,
  files: StaticFiles,
  changes: TestChange[],
): TestChange[] {
  if (files.feature) return changes;

  const supportChanged = nativeSupportChanged(
    files.nativeSupport[0].get(entry.from),
    files.nativeSupport[1].get(entry.to),
    files.before,
    files.after,
  );

  if (files.native && !supportChanged) return changes;

  if (files.native && files.unread && !files.after.length) return changes;

  if (addedNativeTests(files)) return changes;

  if (changes.length && !supportChanged) return changes;

  const title =
    files.native && files.after.length
      ? "Shared code in this test file changed"
      : `Shared ${entry.to.endsWith(".py") ? "unittest" : /\.swift$/i.test(entry.to) ? "XCUITest" : "Playwright"} support code in ${entry.to}`;

  return [
    ...changes,
    {
      ...pathChanges([entry], () => true)[0]!,
      testId: `file:${entry.to}`,
      title,
    },
  ];
}

// The repository path a relative specifier names from one file. A leading
// "/" marks a path that a helper module already resolved against its own
// directory.
export function importTarget(fromPath: string, specifier: string): string {
  return specifier.startsWith("/")
    ? specifier.slice(1)
    : normalisePath([
        ...fromPath.split("/").slice(0, -1),
        ...specifier.split("/"),
      ]);
}

export function normalisePath(parts: string[]): string {
  const out: string[] = [];

  for (const part of parts) {
    if (part === "." || part === "") continue;

    if (part === "..") out.pop();
    else out.push(part);
  }

  return out.join("/");
}

// Equal Git blob IDs prove equal bytes. Changing folders can change imports.
// Every changed path matters:
// setup and assets can affect tests even when capture does not read them.
export function withFileMoves(
  changes: TestChange[],
  entries: NameStatusEntry[] | undefined,
  read: () => { fields: string[]; complete: boolean },
): TestChange[] {
  if (
    !entries?.some(({ code }) => code === "R") ||
    !entries.every(
      ({ code, from, to }) =>
        code === "R" || (isDocumentation(from) && isDocumentation(to)),
    )
  )
    return changes;

  // Keep the path listing's existing byte bound. An incomplete extra read
  // cannot justify a move claim, even if all visible entries are identical.
  const raw = read();

  if (!raw.complete) return changes;
  const moves = nameStatusEntries(raw.fields);

  if (
    !moves.every(
      ({ contentIdentical, from, to }) =>
        contentIdentical || (isDocumentation(from) && isDocumentation(to)),
    )
  )
    return changes;

  return changes.map((change) =>
    change.status === "renamed" &&
    moves.some(
      ({ contentIdentical, from, to }) =>
        contentIdentical &&
        from === change.previousPath &&
        to === change.path &&
        from.slice(0, from.lastIndexOf("/") + 1) ===
          to.slice(0, to.lastIndexOf("/") + 1),
    )
      ? { ...change, fileMovedOnly: true as const }
      : change,
  );
}

// Measure every captured list, including setup names used only in wording.
function factLists(fact: TestFact): string[][] {
  return [
    fact.interactions,
    fact.assertions,
    fact.semanticLocators,
    fact.steps,
    fact.setup ?? [],
    fact.expectations,
    fact.unphrasedOutcomes ?? [],
  ];
}

export function longestText(fact: TestFact): number {
  let longest = fact.testClass?.length ?? 0;

  for (const list of factLists(fact))
    for (const item of list) longest = Math.max(longest, item.length);

  return longest;
}

export function mostItems(fact: TestFact): number {
  const sizes = factLists(fact).map((list) => list.length);

  return Math.max(fact.suite.length, ...sizes);
}

type FocusRange = { path: string; start: number; end: number; call: string };

export function focusedRanges(path: string, source: string): FocusRange[] {
  if (!source.includes(".only")) return [];
  const file = parse(path, source);

  if (firstSyntaxError(file)) return [];
  const ranges: FocusRange[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      classifyCall(node.expression)?.modifiers.includes("only")
    )
      ranges.push({
        path,
        start: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
        end: file.getLineAndCharacterOfPosition(node.end).line + 1,
        call: node.expression.getText(file),
      });
    ts.forEachChild(node, visit);
  };

  visit(file);

  return ranges;
}

export function withFocus(
  facts: TestFact[],
  ranges: FocusRange[],
  paths: Set<string>,
): TestFact[] {
  if (!ranges.length) return facts;

  const first = [...ranges].sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : a.start - b.start,
  )[0]!;

  const reason =
    `left out by ${first.call} at ${first.path}:${first.start}`.slice(
      0,
      MAX_TEXT,
    );

  return facts.map((fact) => {
    if (
      fact.kind === "script" ||
      fact.skipped ||
      !paths.has(fact.path) ||
      ranges.some(
        (range) =>
          range.path === fact.path &&
          fact.line >= range.start &&
          fact.line <= range.end,
      )
    )
      return fact;

    // Left out for certain, so a skip state that was unknown is decided.
    const { skipUnknown, ...known } = fact;

    void skipUnknown;

    return { ...known, skipped: reason };
  });
}

// Head only, like the spec: the behaviour assessment reads the head state
// (.agents/ARCHITECTURE.md, "Tags"). Absent when there are none, so a
// repository with no @cdc scenario gets the artifact it got before.
export function cdcField(cdc: CdcScenario[]) {
  return cdc.length ? { cdcScenarios: cdc } : {};
}

type Units = NonNullable<ReturnType<typeof readUnittest>["supportUnits"]>;

export type NativeSupport = {
  supportHash?: string | undefined;
  supportUnits?: Units | undefined;
};

export function nativeSupportChanged(
  base: NativeSupport | undefined,
  head: NativeSupport | undefined,
  before: TestFact[],
  after: TestFact[],
): boolean {
  if (!base?.supportUnits && !head?.supportUnits)
    return base?.supportHash !== head?.supportHash;

  return usedSupportChanged(
    base?.supportUnits,
    head?.supportUnits,
    before,
    after,
  );
}

function usedSupportChanged(
  base: Units = {},
  head: Units = {},
  before: TestFact[],
  after: TestFact[],
): boolean {
  if (
    wholeFile(base, head, ![before.length, after.length].some(Boolean)) ||
    before.some(
      (test) =>
        after.some((other) => other.id === test.id) &&
        ![base[test.id], head[test.id]].every(Boolean),
    )
  )
    return base["<file>"]?.hash !== head["<file>"]?.hash;

  if (base["<module>"]?.hash !== head["<module>"]?.hash) return true;
  const surviving = new Set(after.map((test) => test.id));

  const pending = before.flatMap((test) =>
    surviving.has(test.id) ? [test.id] : [],
  );

  pending.push("<module>");

  return reachedSupportChanged(base, head, pending);
}

function reachedSupportChanged(
  base: Units,
  head: Units,
  pending: string[],
): boolean {
  const reached = new Set<string>();

  while (pending.length) {
    const name = pending.pop()!;

    if (reached.has(name)) continue;
    reached.add(name);

    if (headOnlyBareName(base, name)) continue;

    if (base[name]?.hash !== head[name]?.hash) return true;
    pending.push(...supportRefs(base[name]), ...supportRefs(head[name]));
  }

  return false;
}

function headOnlyBareName(base: Units, name: string): boolean {
  return !base[name] && !name.includes(".");
}

function wholeFile(base: Units, head: Units, empty: boolean): boolean {
  return empty || !!base["<fallback>"] || !!head["<fallback>"];
}

function supportRefs(unit: Units[string] | undefined): string[] {
  return unit?.refs ?? [];
}

// A list past its cap keeps its first entries, and says how many it had.
export function firstOf<T>(
  entries: T[],
  cap: number,
): { entries: T[]; over?: { found: number; cap: number } } {
  return entries.length > cap
    ? { entries: entries.slice(0, cap), over: { found: entries.length, cap } }
    : { entries };
}

// A ref past the test-file cap: capture reads none of its test files, so
// it finds nothing in them and calls each candidate test file unread.
export function noTestFilesRead(unread: (path: string) => boolean) {
  return {
    tests: [],
    unparsed: [],
    cdc: [],
    newlyIgnored: [],
    nativeSupport: new Map<string, NativeSupport>(),
    unread,
    source: () => undefined,
    readAsTest: () => false,
    isSupport: () => false,
    isScriptSupport: () => false,
    noTests: () => undefined,
    unconfiguredLibrary: () => undefined,
    unconfiguredFiles: new Map<string, string>(),
  };
}

type UnreadAtRef = {
  unparsed: UnparsedTest[];
  source: (path: string) => string | undefined;
};

type Tree = string | [ts.SyntaxKind, ...Tree[]];

// A node's parse tree printed the same way whatever its layout: the kind of
// each node and the text of each token, without comments or whitespace. A
// string or template keeps its spaces. A line break that ends a statement,
// as after `return`, changes the tree, so it counts; reindenting or a line
// break inside a statement does not.
function tree(node: ts.Node, file: ts.SourceFile): Tree {
  const children = node.getChildren(file);

  return children.length
    ? [
        node.kind,
        ...children
          .filter((child) => !ts.isJSDoc(child))
          .map((child) => tree(child, file)),
      ]
    : node.getText(file);
}

// The node of a file that spans exactly the range extraction recorded for
// an unread entry's call, or the outermost one when several do.
function nodeAt(
  file: ts.SourceFile,
  [start, end]: readonly [number, number],
): ts.Node | undefined {
  const find = (node: ts.Node): ts.Node | undefined => {
    if (node.pos > start || end > node.end) return undefined;

    if (node.getStart(file) === start && node.getEnd() === end) return node;

    return ts.forEachChild(node, find);
  };

  return ts.forEachChild(file, find);
}

// One key per unread entry of one revision of a file: its reason and the
// parse tree of the exact call extraction read it from, so another call on the
// same line, an annotation such as `test.skip(true, why)` say, never stands
// in for it. An entry read from no call, from a reader other than the
// TypeScript one say, keys by its line's text. The file is parsed once, and
// only when an entry has a call.
function unreadKeys(
  path: string,
  source: string,
  entries: UnparsedTest[],
): string[] {
  let file: ts.SourceFile | undefined;
  const lines = source.split("\n");

  const callKey = (range: readonly [number, number]) => {
    file ??= parse(path, source);
    const node = nodeAt(file, range);

    return node && JSON.stringify(tree(node, file));
  };

  return entries.map((entry) => {
    const range = unreadCallRange(entry);

    const key =
      (range && callKey(range)) ?? lines[entry.line - 1]?.trim() ?? "";

    return `${entry.reason}\0${key}`;
  });
}

// The unread entries of one changed test file that the PR adds or edits.
// A head entry is unchanged when an unmatched base entry of the file has
// the same reason and the same call tree, so an entry that only moved or
// was reindented keeps no mark, and any other edit inside the call marks
// it, a line break that ends a statement among them. Only an exact match pairs, so a test inserted above one that opens
// the same way is the one marked.
export function changedUnreadEntries(
  { code, from, to }: NameStatusEntry,
  base: UnreadAtRef,
  head: UnreadAtRef,
): UnparsedTest[] {
  const after = head.unparsed.filter((entry) => entry.path === to);

  if (code === "D" || !after.length) return [];

  const before =
    code === "A" ? [] : base.unparsed.filter((entry) => entry.path === from);

  if (!before.length) return after;
  const unmatched = unreadKeys(from, base.source(from) ?? "", before);
  const keys = unreadKeys(to, head.source(to) ?? "", after);

  return after.filter((_, index) => {
    const match = unmatched.indexOf(keys[index] ?? "");

    if (match < 0) return true;
    unmatched.splice(match, 1);

    return false;
  });
}

// The report rejects an artifact with an empty test title or suite name, so
// capture never writes one, whichever reader produced it. A test with no
// title becomes an unread entry. An empty suite name is left out, as
// Playwright leaves an empty describe title out of a test's title path.
export function namedTests(facts: TestFact[]) {
  const tests: TestFact[] = [];
  const untitled: UnparsedTest[] = [];

  for (const fact of facts) {
    if (!fact.title)
      untitled.push({
        path: fact.path,
        line: fact.line,
        reason: UNTITLED_TEST,
      });
    else if (fact.suite.includes(""))
      tests.push({ ...fact, suite: fact.suite.filter(Boolean) });
    else tests.push(fact);
  }

  return { tests, untitled };
}

type TestFieldCap = {
  keeps: (count: number) => boolean;
  result: () => { found: number; cap: number; dropped: number } | undefined;
};

export function fitTestFacts(
  tests: TestFact[],
  cap: number,
  {
    textCap,
    itemCap,
    incomplete,
    display,
  }: {
    textCap: TestFieldCap;
    itemCap: TestFieldCap;
    incomplete: Set<string>;
    display: (fact: TestFact) => TestFact;
  },
) {
  const fitted = tests.filter((fact) => {
    const kept =
      textCap.keeps(longestText(fact)) && itemCap.keeps(mostItems(fact));

    if (!kept) incomplete.add(fact.path);

    return kept;
  });

  for (const fact of fitted.slice(cap)) incomplete.add(fact.path);

  const limited = firstOf(fitted, cap);
  const testText = textCap.result();
  const testItems = itemCap.result();

  return {
    entries: limited.entries.map(display),
    fields: {
      ...(fitted.length > cap
        ? { testsCut: { found: fitted.length, cap } }
        : {}),
      ...(testText ? { testText } : {}),
      ...(testItems ? { testItems } : {}),
    },
  };
}
