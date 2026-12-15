// Which repository lines a recorded script holds as code, and which of them
// ran. Exact rules: docs/design/code-to-test-linking-contract.md, "Line
// mapping". Pure: the caller supplies every text.
import ts from "typescript";
import type { MapEntry } from "./source-map.js";

export type Lines = [number, number][];

export type CoverageRange = {
  startOffset: number;
  endOffset: number;
  count: number;
};

export type ScriptLines = { executable: Lines; ran: Lines };

export function mergeLines(lines: Lines): Lines {
  const result: Lines = [];

  for (const [start, end] of [...lines].sort(
    (a, b) => a[0] - b[0] || a[1] - b[1],
  )) {
    const previous = result.at(-1);

    if (previous && start <= previous[1] + 1)
      previous[1] = Math.max(previous[1], end);
    else result.push([start, end]);
  }

  return result;
}

function validRanges(ranges: CoverageRange[], length: number): boolean {
  return ranges.every(
    (r) => r.endOffset >= r.startOffset && r.endOffset <= length,
  );
}

// The parser tells the scanner where a slash or closing brace continues a
// literal. Without this, a template's tail can look like a new template.
function literalStarts(source: ts.SourceFile) {
  const templates = new Set<number>();
  const regexes = new Set<number>();

  function visit(node: ts.Node): void {
    if (ts.isTemplateSpan(node)) templates.add(node.literal.getStart(source));

    if (ts.isRegularExpressionLiteral(node)) regexes.add(node.getStart(source));
    ts.forEachChild(node, visit);
  }

  visit(source);

  return { templates, regexes };
}

function ranAt(position: number, ranges: CoverageRange[]): boolean {
  const inner = ranges
    .filter((r) => r.startOffset <= position && position < r.endOffset)
    .sort(
      (a, b) => a.endOffset - a.startOffset - (b.endOffset - b.startOffset),
    )[0];

  return inner !== undefined && inner.count > 0;
}

function lineRan(
  span: { left: number; right: number },
  ranges: CoverageRange[],
): boolean {
  const positions = [
    span.left,
    ...ranges
      .flatMap((r) => [r.startOffset, r.endOffset])
      .filter((offset) => offset > span.left && offset < span.right),
  ];

  return positions.some((position) => ranAt(position, ranges));
}

/**
 * A script with no map maps to itself: each line that holds a token is
 * executable, and it ran when V8's innermost range there counted above zero.
 */
export function classifyScript(
  text: string,
  ranges: CoverageRange[],
): ScriptLines | undefined {
  let failed = false;

  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    text,
    () => {
      failed = true;
    },
  );

  const source = ts.createSourceFile(
    "script.js",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );

  const { templates, regexes } = literalStarts(source);

  if (!validRanges(ranges, text.length)) return undefined;
  const starts = source.getLineStarts();
  const executable: Lines = [];
  const ran: Lines = [];
  let token: ts.SyntaxKind;

  while ((token = scanner.scan()) !== ts.SyntaxKind.EndOfFileToken) {
    const start = scanner.getTokenPos();

    if (templates.has(start)) token = scanner.reScanTemplateToken(false);

    if (regexes.has(start)) token = scanner.reScanSlashToken();

    if (token === ts.SyntaxKind.Unknown) failed = true;
    const end = scanner.getTextPos();
    const first = source.getLineAndCharacterOfPosition(start).line;

    const last = source.getLineAndCharacterOfPosition(
      Math.max(start, end - 1),
    ).line;

    for (let line = first; line <= last; line++) {
      executable.push([line + 1, line + 1]);
      const left = Math.max(start, starts[line]!);
      const right = Math.min(end, starts[line + 1] ?? text.length);

      if (lineRan({ left, right }, ranges)) ran.push([line + 1, line + 1]);
    }
  }

  return failed
    ? undefined
    : { executable: mergeLines(executable), ran: mergeLines(ran) };
}

const KINDS = new Map([
  [".ts", ts.ScriptKind.TS],
  [".mts", ts.ScriptKind.TS],
  [".cts", ts.ScriptKind.TS],
  [".tsx", ts.ScriptKind.TSX],
  [".jsx", ts.ScriptKind.JSX],
  [".js", ts.ScriptKind.JS],
  [".mjs", ts.ScriptKind.JS],
  [".cjs", ts.ScriptKind.JS],
]);

function scriptKind(path: string): ts.ScriptKind | undefined {
  const extension = /\.[^./]+$/.exec(path)?.[0] ?? "";

  return KINDS.get(extension.toLowerCase());
}

function isDocumentation(node: ts.Node): boolean {
  return (
    node.kind >= ts.SyntaxKind.FirstJSDocNode &&
    node.kind <= ts.SyntaxKind.LastJSDocNode
  );
}

// Every token the parser read, as [start, end) offsets. Comments and
// whitespace are trivia, so they are never tokens.
function tokens(source: ts.SourceFile): [number, number][] {
  const spans: [number, number][] = [];

  function visit(node: ts.Node): void {
    if (isDocumentation(node)) return;
    const children = node.getChildren(source);

    if (children.length) {
      children.forEach(visit);

      return;
    }

    if (node.kind === ts.SyntaxKind.EndOfFileToken) return;

    if (ts.isJsxText(node) && node.containsOnlyTriviaWhiteSpaces) return;
    const start = node.getStart(source);

    if (node.end > start) spans.push([start, node.end]);
  }

  visit(source);

  return spans.sort((a, b) => a[0] - b[0]);
}

// The parser recovers from syntax errors, so a file with any is unclassified.
function parses(text: string, path: string): boolean {
  const output = ts.transpileModule(text, {
    fileName: path,
    reportDiagnostics: true,
    compilerOptions: {
      jsx: ts.JsxEmit.Preserve,
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
  });

  return !output.diagnostics?.length;
}

function parse(text: string, path: string, kind: ts.ScriptKind) {
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
}

/** The 1-based lines of a source file that hold code, or undefined. */
export function sourceCodeLines(
  text: string,
  path: string,
): Set<number> | undefined {
  const kind = scriptKind(path);

  if (kind === undefined || !parses(text, path)) return undefined;
  const source = parse(text, path, kind);
  const lines = new Set<number>();

  for (const [start, end] of tokens(source)) {
    const first = source.getLineAndCharacterOfPosition(start).line;
    const last = source.getLineAndCharacterOfPosition(end - 1).line;

    for (let line = first; line <= last; line++) lines.add(line + 1);
  }

  return lines;
}

/** Token spans of the script V8 ran, with its line starts, or undefined. */
export function scriptTokens(
  text: string,
): { spans: [number, number][]; lineStarts: readonly number[] } | undefined {
  if (!parses(text, "script.js")) return undefined;
  const source = parse(text, "script.js", ts.ScriptKind.JS);

  return { spans: tokens(source), lineStarts: source.getLineStarts() };
}

type CountSpan = [number, number, number];

// V8's ranges nest. Flatten them so each offset has its innermost count.
// Equal ranges keep the first one listed, as the unmapped path does.
export function innermostCounts(
  ranges: CoverageRange[],
): CountSpan[] | undefined {
  const sorted = ranges
    .map((range, index) => ({ ...range, index }))
    .sort(
      (a, b) =>
        a.startOffset - b.startOffset ||
        b.endOffset - a.endOffset ||
        b.index - a.index,
    );

  const spans: CountSpan[] = [];
  const stack: typeof sorted = [];
  let position = 0;

  const emit = (to: number) => {
    const top = stack.at(-1);

    if (top && to > position) spans.push([position, to, top.count]);
    position = Math.max(position, to);
  };

  for (const range of sorted) {
    while (stack.length && stack.at(-1)!.endOffset <= range.startOffset) {
      emit(stack.at(-1)!.endOffset);
      stack.pop();
    }

    if (stack.length && stack.at(-1)!.endOffset < range.endOffset)
      return undefined;
    emit(range.startOffset);
    position = range.startOffset;
    stack.push(range);
  }

  while (stack.length) {
    emit(stack.at(-1)!.endOffset);
    stack.pop();
  }

  return spans;
}

function find<T extends readonly number[]>(
  items: T[],
  offset: number,
): T | undefined {
  let low = 0;
  let high = items.length - 1;

  while (low <= high) {
    const middle = (low + high) >> 1;
    const item = items[middle]!;

    if (offset < item[0]!) high = middle - 1;
    else if (offset >= item[1]!) low = middle + 1;
    else return item;
  }

  return undefined;
}

export type MappedSource = { executable: Set<number> };

// The first token in [from, to), as an offset, or undefined.
function firstToken(
  spans: [number, number][],
  from: number,
  to: number,
): number | undefined {
  const inside = find(spans, from);

  if (inside) return from;
  let low = 0;
  let high = spans.length;

  while (low < high) {
    const middle = (low + high) >> 1;

    if (spans[middle]![0] < from) low = middle + 1;
    else high = middle;
  }

  const next = spans[low];

  return next && next[0] < to ? next[0] : undefined;
}

// Where each entry's span ends: the next entry on its generated line, or
// the end of that line.
function spanEnds(
  entries: MapEntry[],
  lineStarts: readonly number[],
  length: number,
): number[] {
  return entries.map((entry, index) => {
    const next = entries[index + 1];
    const start = lineStarts[entry.line] ?? length;

    if (next && next.line === entry.line) return start + next.column;

    return (lineStarts[entry.line + 1] ?? length + 1) - 1;
  });
}

/**
 * Mark source lines through a map. Each entry stands for the built code in
 * its span, up to the next entry on that line, and the first token in that
 * span is where it is tested. A source line is executable when its own file
 * holds code there and an entry's span holds a token. It ran when the
 * innermost range at that token counted above zero.
 */
export function mapLines(input: {
  entries: MapEntry[];
  script: NonNullable<ReturnType<typeof scriptTokens>>;
  counts: CountSpan[];
  sources: Map<number, MappedSource>;
}): Map<number, ScriptLines> {
  const found = new Map<number, ScriptLines>();
  const { lineStarts, spans } = input.script;
  const length = lineStarts.at(-1) ?? 0;
  const ends = spanEnds(input.entries, lineStarts, length);

  for (const [index, entry] of input.entries.entries()) {
    if (entry.source === undefined || entry.sourceLine === undefined) continue;
    const source = input.sources.get(entry.source);
    const start = lineStarts[entry.line];

    if (!source || start === undefined) continue;
    const line = entry.sourceLine + 1;
    const offset = firstToken(spans, start + entry.column, ends[index]!);

    if (offset === undefined || !source.executable.has(line)) continue;
    const lines = found.get(entry.source) ?? { executable: [], ran: [] };
    found.set(entry.source, lines);
    lines.executable.push([line, line]);

    if ((find(input.counts, offset)?.[2] ?? 0) > 0)
      lines.ran.push([line, line]);
  }

  return new Map(
    [...found].map(([index, lines]) => [
      index,
      { executable: mergeLines(lines.executable), ran: mergeLines(lines.ran) },
    ]),
  );
}
