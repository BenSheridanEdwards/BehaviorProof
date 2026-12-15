import { createHash } from "node:crypto";
import {
  PythonBlocks,
  runtimeTestName,
  type Block,
} from "./unittest-blocks.js";

import { stableTestId, titleDeduction } from "./extract.js";
import type { Deduction, TestFact, UnparsedTest } from "./types.js";
import {
  PythonProblem,
  scanPython,
  splitTokens,
  stringValue,
  type PythonStatement,
} from "./unittest-scan.js";

import { calls, words, displayName } from "./unittest-phrases.js";
import { condition } from "./unittest-conditions.js";
import { PythonInspector, type Inspection } from "./unittest-inspect.js";
import { canonical, importedHelpers } from "./unittest-helpers.js";

// Static capture only. This reader never imports or runs Python.
export type ReadUnittest = {
  parses: boolean;
  facts: TestFact[];
  unparsed: UnparsedTest[];
  tooManySteps: number[];
  supportHash?: string;
  supportUnits?: Record<string, { hash: string; refs: string[] }>;
};

const unique = (items: string[]) => [...new Set(items)];
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
const SOURCE_LINE_LIMIT = 80;

type SkipState = {
  skipped?: string;
  conditional: boolean;
  expectedFailure: boolean;
};

function skipState(block: Block, names: Map<string, string>): SkipState {
  const result: SkipState = { conditional: false, expectedFailure: false };

  for (const decorator of block.decorators) {
    const name = canonical(decorator.tokens.slice(1).join(""), names);

    const match =
      /^(?:unittest\.)?(skip|skipIf|skipUnless|expectedFailure)(?:\(|$)/.exec(
        name,
      );

    if (!match) continue;
    const kind = match[1]!;

    if (kind === "expectedFailure") {
      result.expectedFailure = true;
      continue;
    }

    const selected =
      kind === "skip"
        ? true
        : condition(calls(decorator.tokens)[0]?.args[0] ?? [], {
            drivers: new Set(),
            values: new Map(),
          });

    if (selected === undefined) result.conditional = true;
    else if (kind === "skipUnless" ? !selected : selected)
      result.skipped = `marked ${kind}`;
  }

  return result;
}

function docstring(block: Block): PythonStatement | undefined {
  const first = block.body[0];

  return first?.tokens.length === 1 &&
    stringValue(first.tokens[0]) !== undefined
    ? first
    : undefined;
}

function grade(
  title: string,
  result: Inspection,
): Pick<TestFact, "orientation" | "readability"> {
  const orientation: Deduction[] = [];
  const readability: Deduction[] = [];
  const badTitle = titleDeduction(title);

  if (badTitle) readability.push(badTitle);

  if (!result.interactions.size)
    orientation.push({
      points: 30,
      reason: "no user or product action could be read",
      principle: "P2",
    });

  if (!result.assertions.size && !result.unreadOutcome)
    orientation.push({
      points: 35,
      reason: "does not assert an observable outcome",
      principle: "P3",
    });

  if (!result.assertions.size || result.unreadOutcome)
    readability.push({
      points: 30,
      reason: !result.unreadOutcome
        ? "asserts nothing, so no outcome can be read from the test"
        : result.assertions.size
          ? "some outcomes could not be read"
          : "no outcome could be read",
      principle: "P7",
    });

  const score = (deductions: Deduction[]) => ({
    score: Math.max(
      0,
      100 - deductions.reduce((sum, item) => sum + item.points, 0),
    ),
    deductions,
  });

  return { orientation: score(orientation), readability: score(readability) };
}

function blockSource(lines: string[], block: Block, omitDoc = false): string {
  const doc = omitDoc ? docstring(block) : undefined;

  return lines
    .slice(block.header.line - 1, block.body.at(-1)?.end ?? block.header.end)
    .flatMap((line, index) =>
      doc &&
      index + block.header.line >= doc.line &&
      index + block.header.line <= doc.end
        ? []
        : [line.slice(Math.min(block.header.indent, line.search(/\S|$/)))],
    )
    .join("\n")
    .trimEnd();
}

function signatureCall(previous: string): boolean {
  return (
    /^[\w)\]]+$/.test(previous) &&
    ![
      "in",
      "return",
      "yield",
      "assert",
      "if",
      "while",
      "not",
      "and",
      "or",
    ].includes(previous)
  );
}

function signatureStrings(tokens: string[]): string[] {
  const result: string[] = [];
  let pending: string | undefined;

  for (const token of tokens) {
    const value = /^[rubf]*b[rubf]*['"]/i.test(token)
      ? undefined
      : stringValue(token);

    if (value !== undefined) pending = (pending ?? "") + value;
    else {
      if (pending !== undefined) result.push(JSON.stringify(pending));
      pending = undefined;
      result.push(token);
    }
  }

  if (pending !== undefined) result.push(JSON.stringify(pending));

  return result.filter((token, at) => {
    const opening = token === "(" ? at : at - 2;

    return !(
      (token === "(" || token === ")") &&
      result[opening] === "(" &&
      result[opening + 2] === ")" &&
      stringValue(result[opening + 1]) !== undefined &&
      !signatureCall(result[opening - 1] ?? "")
    );
  });
}

// A singleton tuple needs its comma. Calls, lists and dictionaries do not
// need a final comma, so layout changes there keep the same signature.
function signatureTokens(tokens: string[]): string[] {
  const brackets: { open: string; call: boolean; commas: number }[] = [];

  return tokens.filter((token, at) => {
    if (["(", "[", "{"].includes(token))
      brackets.push({
        open: token,
        call: signatureCall(tokens[at - 1] ?? ""),
        commas: 0,
      });

    if ([")", "]", "}"].includes(token)) brackets.pop();
    const bracket = brackets.at(-1);

    if (token !== "," || !bracket) return true;
    bracket.commas += 1;

    return (
      ![")", "]", "}"].includes(tokens[at + 1]!) ||
      (bracket.open === "(" && !bracket.call && bracket.commas === 1)
    );
  });
}

type StatementSignature = [number, string[]];

function signatureStatements(
  tokens: string[],
  level: number,
): StatementSignature[] {
  if (tokens[0] === "with") {
    if (tokens[1] === "(" && tokens.at(-2) === ")")
      tokens = ["with", ...tokens.slice(2, -2), ":"];

    if (tokens.at(-2) === ",") tokens = [...tokens.slice(0, -2), ":"];
  }

  let depth = 0;

  const boundary = tokens.findIndex((token) => {
    if (["(", "[", "{"].includes(token)) depth += 1;

    if ([")", "]", "}"].includes(token)) depth -= 1;

    return token === ":" && depth === 0;
  });

  if (boundary >= 0 && boundary < tokens.length - 1)
    return [
      [level, signatureTokens(signatureStrings(tokens.slice(0, boundary + 1)))],
      ...signatureStatements(tokens.slice(boundary + 1), level + 1),
    ];

  return splitTokens(tokens, ";").map((statement) => [
    level,
    signatureTokens(signatureStrings(statement)),
  ]);
}

// Hash logical statements and nesting, rather than their physical layout.
function blockSignature(block: Block, omitDoc = true): string {
  const doc = omitDoc ? docstring(block) : undefined;
  const levels = [block.header.indent];

  return JSON.stringify(
    [block.header, ...block.body].flatMap((statement) => {
      if (
        statement === doc ||
        ["import", "from"].includes(statement.tokens[0]!)
      )
        return [];

      while (levels.length > 1 && statement.indent < levels.at(-1)!)
        levels.pop();

      if (statement.indent > levels.at(-1)!) levels.push(statement.indent);

      // Inline suites and semicolons can put a docstring or import beside
      // executable code. Bare string literals have no effect in Python.
      return signatureStatements(statement.tokens, levels.length).filter(
        ([, tokens]) =>
          !["import", "from"].includes(tokens[0]!) &&
          !(tokens.length === 1 && stringValue(tokens[0]) !== undefined),
      );
    }),
  );
}

function supportHash(
  index: PythonBlocks,
  statements: PythonStatement[],
): string {
  const omitted = new Set(
    index.all
      .filter(
        (block) =>
          block.kind === "def" &&
          block.parent?.kind === "class" &&
          block.name.startsWith("test"),
      )
      .flatMap((block) => [block.header, ...block.body]),
  );

  for (const block of index.all) {
    const doc = docstring(block);

    if (doc) omitted.add(doc);
  }

  const moduleDoc = statements[0];

  if (
    moduleDoc?.tokens.length === 1 &&
    stringValue(moduleDoc.tokens[0]) !== undefined
  )
    omitted.add(moduleDoc);

  const remaining = statements.filter(
    (statement) =>
      !omitted.has(statement) &&
      !["import", "from"].includes(statement.tokens[0]!),
  );

  const header = { tokens: [], indent: -1, line: 0, end: 0 };

  return hash(
    blockSignature({
      name: "",
      kind: "def",
      header,
      body: remaining,
      own: remaining,
      decorators: [],
    }),
  );
}

function supportNames(
  items: PythonStatement[],
  units: NonNullable<ReadUnittest["supportUnits"]>,
): string[] {
  return unique(
    items
      .flatMap((item) =>
        item.tokens.flatMap((token, at) => {
          if (/^[rf]*f[rf]*['"]/i.test(token))
            return token.match(/[\p{L}_][\p{L}\p{N}_.]*/gu) ?? [];

          if (
            item.tokens[at - 1] === "." &&
            ["self", "cls"].includes(item.tokens[at - 2]!)
          )
            return `${item.tokens[at - 2]}.${token}`;
          const member = `${item.tokens[at - 2]}.${token}`;
          const field = `${token}.${item.tokens[at + 2]}`;

          if (item.tokens[at + 1] === "." && units[field])
            return `<class:${token}>`;

          return item.tokens[at - 1] === "." && units[member] ? member : token;
        }),
      )
      .filter(
        (token) => units[token] || /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(token),
      ),
  );
}

function unitKey(block: Block): string {
  if (
    !block.parent &&
    /^(?:setUpModule|tearDownModule|load_tests)$/.test(block.name)
  )
    return "<module>";

  return block.parent ? `${block.parent.name}.${block.name}` : block.name;
}

function supportScope(
  index: PythonBlocks,
  statements: PythonStatement[],
  facts: TestFact[],
) {
  // SAFETY: An empty map without a prototype can hold every Python name.
  const units = Object.create(null) as NonNullable<
    ReadUnittest["supportUnits"]
  >;

  const covered = new Set<PythonStatement>();
  const assignments: Block[] = [];

  const names = (items: PythonStatement[]) => supportNames(items, units);

  const refs = (
    items: PythonStatement[],
    owner?: Block,
    classBody = false,
  ): string[] =>
    names(items).map((name) => {
      const local = name.replace(/^(?:self|cls)\./, "");

      const member =
        owner &&
        (classBody || local !== name) &&
        index.lineage(owner).find((base) => units[`${base.name}.${local}`]);

      return member ? `${member.name}.${local}` : name;
    });

  const add = (name: string, block: Block, items: PythonStatement[]) => {
    const previous = units[name];

    if (previous && name !== "<module>")
      units["<fallback>"] = { hash: "", refs: [] };
    units[name] = {
      hash: hash(
        (previous?.hash ?? "") +
          blockSignature({ ...block, body: [...block.decorators, ...items] }),
      ),
      refs: unique([
        ...(previous?.refs ?? []),
        ...names([block.header, ...block.decorators, ...items]),
      ]),
    };
  };

  for (const block of index.all) {
    if (block.parent?.kind === "def") continue;
    const items = block.kind === "class" ? [] : block.body;
    [block.header, ...block.decorators, ...items].forEach((item) =>
      covered.add(item),
    );

    if (block.parent?.kind !== "class" || !block.name.startsWith("test"))
      add(unitKey(block), block, items);

    moduleDecorators(block).forEach((decorator) =>
      add("<module>", { ...block, header: decorator, decorators: [] }, []),
    );

    if (block.kind === "class" && units[unitKey(block)])
      units[`<class:${unitKey(block)}>`] = units[unitKey(block)]!;
  }

  statements.forEach((item) => {
    if (covered.has(item) || ["import", "from", "@"].includes(item.tokens[0]!))
      return;

    if (item.tokens.length === 1 && stringValue(item.tokens[0]) !== undefined)
      return;

    const owner = index.all.find(
      (block) => block.kind === "class" && block.own.includes(item),
    );

    const name = assignmentName(item.tokens);

    const block: Block = {
      name,
      kind: "def",
      header: item,
      body: [],
      own: [],
      decorators: [],
    };

    if (owner && name !== "<module>") block.parent = owner;
    assignments.push(block);
    add(unitKey(block), block, []);
  });

  for (const block of [...index.all, ...assignments]) {
    const unit = units[unitKey(block)];

    if (unit)
      unit.refs = [
        ...(unitKey(block) === "<module>" ? unit.refs : []),
        ...refs([block.header, ...block.decorators], block.parent, true),
        ...refs(block.kind === "class" ? [] : block.body, block.parent),
      ];

    if (block.kind === "class")
      classSupport(block, unitKey(block), units, refs);
  }

  supportTests(index, facts, units, refs);

  units["<file>"] = { hash: supportHash(index, statements), refs: [] };

  return units;
}

function supportTests(
  index: PythonBlocks,
  facts: TestFact[],
  units: NonNullable<ReadUnittest["supportUnits"]>,
  refs: (
    items: PythonStatement[],
    owner?: Block,
    classBody?: boolean,
  ) => string[],
): void {
  const ids: Record<string, Map<string, Block>> = Object.create(null);
  facts.forEach((fact) => {
    const owner = index.all.find(
      (block) => block.kind === "class" && block.name === fact.testClass,
    );

    if (!owner) return;

    const methods = (ids[`${fact.path}\0${owner.name}`] ??= new Map(
      index
        .methods(owner)
        .map((block) => [
          stableTestId(fact.path, [owner.name], block.name),
          block,
        ]),
    ));

    inheritSupport(owner, index.methods(owner), units, refs);
    const selected = methods.get(fact.id);

    if (selected)
      units[fact.id] = {
        hash: hash(
          JSON.stringify(
            selected.decorators.flatMap((item) =>
              signatureStatements(item.tokens, 0),
            ),
          ),
        ),
        refs: [
          ...refs(
            [
              {
                ...selected.header,
                tokens: selected.header.tokens.filter(
                  (_, at) =>
                    at !== selected.header.tokens.indexOf(selected.name),
                ),
              },
              ...selected.decorators,
            ],
            owner,
            true,
          ),
          ...refs(selected.body, owner),
          ...index.lineage(owner).map((block) => `<class:${block.name}>`),
          ...index
            .lineage(owner)
            .flatMap((block) => index.methods(block))
            .filter((method) =>
              /^(?:__\w+__|run|debug|subTest|doCleanups|_call\w+)$/.test(
                method.name,
              ),
            )
            .map(unitKey),
          ...index
            .lifecycle(owner)
            .flatMap((hook) => [unitKey(hook), `${owner.name}.${hook.name}`]),
        ],
      };
  });
}

function classSupport(
  block: Block,
  key: string,
  units: NonNullable<ReadUnittest["supportUnits"]>,
  refs: (items: PythonStatement[], owner?: Block) => string[],
): void {
  const unit = units[key];

  if (!unit) return;
  units[`<class:${key}>`] = {
    hash: unit.hash,
    refs: refs([block.header, ...block.decorators], block.parent).map((name) =>
      units[`<class:${name}>`] ? `<class:${name}>` : name,
    ),
  };
  unit.refs.push(
    ...Object.keys(units).filter((name) => name.startsWith(`${block.name}.`)),
  );
}

function inheritSupport(
  owner: Block,
  methods: Block[],
  units: NonNullable<ReadUnittest["supportUnits"]>,
  refs: (items: PythonStatement[], owner?: Block) => string[],
): void {
  const inherited = methods.filter(
    (method) =>
      method.parent !== owner && units[`${method.parent!.name}.${method.name}`],
  );

  for (const method of inherited) {
    units[`${owner.name}.${method.name}`] = {
      ...units[`${method.parent!.name}.${method.name}`]!,
      refs: [],
    };
  }

  for (const method of inherited) {
    units[`${owner.name}.${method.name}`]!.refs = refs(
      [method.header, ...method.decorators, ...method.body],
      owner,
    );
  }
}

function testTitle(block: Block): string {
  return (
    stringValue(docstring(block)?.tokens[0])
      ?.trim()
      .split("\n")[0]
      ?.trim()
      .replace(/[.!?;:]+$/, "") ||
    words(block.name.replace(/^test_?/, "")) ||
    block.name
  );
}

function firstSkipped(
  states: ReturnType<typeof skipState>[],
  setupSkip: string | undefined,
  bodySkip: string | undefined,
  asyncSkip: string | undefined,
): string | undefined {
  return (
    states.map((state) => state.skipped).find(Boolean) ??
    setupSkip ??
    bodySkip ??
    asyncSkip
  );
}

function factAt(
  path: string,
  lines: string[],
  block: Block,
  context: {
    index: PythonBlocks;
    owner: Block;
    inspector: PythonInspector;
    unparsed: UnparsedTest[];
  },
): TestFact {
  const states = [block, ...context.index.lineage(context.owner)].map((item) =>
    skipState(item, context.index.namesFor(item)),
  );

  const result = context.inspector.read(
    block,
    context.owner,
    states.some((state) => state.conditional),
  );

  if (states.some((state) => state.expectedFailure)) {
    result.unreadOutcome ||= result.assertions.size > 0;
    result.assertions.clear();
    result.expectations.clear();
    result.unread.push({
      line: block.header.line,
      reason: `test ${displayName(block.name)} is expected to fail, so its outcomes are not counted`,
    });
  }

  for (const note of result.unread)
    context.unparsed.push({
      path,
      ...note,
      scope: {
        kind: "tests",
        testIds: [stableTestId(path, [context.owner.name], block.name)],
      },
    });
  const title = testTitle(block);

  const suiteName =
    words(context.owner.name.replace(/Tests?$/, "")) || context.owner.name;

  const lifecycle = context.index.lifecycle(context.owner);

  const setupSkip = ["setUp", "setUpClass"]
    .map((name) => context.index.methodMap(context.owner).get(name))
    .flatMap((hook) =>
      hook ? [context.inspector.read(hook, context.owner).skipped] : [],
    )
    .find(Boolean);

  const notRunning = firstSkipped(
    states,
    setupSkip,
    result.skipped,
    context.index.asyncSkip(block, context.owner),
  );

  const steps = [...result.steps.keys()];
  const assertions = [...result.assertions.keys()];

  const stepCounts = steps.map((phrase) => result.steps.get(phrase)!);

  const assertionCounts = assertions.map(
    (name) => result.assertions.get(name)!,
  );

  const source = blockSource(lines, block).split("\n");

  const bounded =
    source.length <= SOURCE_LINE_LIMIT
      ? source.join("\n")
      : [
          ...source.slice(0, SOURCE_LINE_LIMIT),
          `# … ${source.length - SOURCE_LINE_LIMIT} more lines`,
        ].join("\n");

  return {
    id: stableTestId(path, [context.owner.name], block.name),
    path,
    line: block.header.line,
    title,
    suite: [suiteName.charAt(0).toUpperCase() + suiteName.slice(1)],
    testClass: context.owner.name,
    interactions: [...result.interactions],
    assertions,
    semanticLocators: [],
    steps,
    expectations: [...result.expectations],
    ...grade(title, result),
    source: bounded,
    sourceHash: hash(
      [
        blockSignature(block, true),
        notRunning ?? "",
        ...lifecycle.map((hook) => blockSignature(hook)),
        ...unique([...result.reached].map((helper) => blockSignature(helper))),
      ].join("\0"),
    ),
    ...(result.setup.size ? { setup: [...result.setup] } : {}),
    ...(Object.keys(result.stepHelpers).length
      ? { stepHelpers: { ...result.stepHelpers } }
      : {}),
    ...(stepCounts.some((count) => count > 1) ? { stepCounts } : {}),
    ...(assertionCounts.some((count) => count > 1) ? { assertionCounts } : {}),
    ...(notRunning ? { skipped: notRunning } : {}),
  };
}

function testFacts(
  path: string,
  lines: string[],
  index: PythonBlocks,
  options: {
    maxItems: number;
    imported: (name: string, block: Block) => boolean;
  },
) {
  const facts: TestFact[] = [];
  const unparsed: UnparsedTest[] = [];
  const inspector = new PythonInspector(index, options.imported);
  const { maxItems } = options;

  let exhaustedAt = 0;
  const remaining: string[] = [];

  for (const { owner, block } of index.tests(path, unparsed, maxItems)) {
    const scope = {
      kind: "tests" as const,
      testIds: [stableTestId(path, [owner.name], block.name)],
    };

    if (exhaustedAt) {
      remaining.push(...scope.testIds);
      continue;
    }

    let fact: TestFact;

    try {
      fact = factAt(path, lines, block, {
        index,
        owner,
        inspector,
        unparsed,
      });
    } catch (error) {
      if (
        error instanceof PythonProblem &&
        error.detail === "helper expansion exceeds the per-file read bound"
      ) {
        remaining.push(...scope.testIds);
        exhaustedAt = block.header.line;
        continue;
      }

      if (
        !(error instanceof PythonProblem) ||
        error.detail !== "helper expansion exceeds the read bound"
      )
        throw error;
      unparsed.push({
        path,
        line: block.header.line,
        scope,
        reason: error.detail,
      });
      continue;
    }

    const count = Math.max(
      fact.steps.length,
      fact.assertions.length,
      fact.expectations.length,
      fact.setup?.length ?? 0,
    );

    if (count > maxItems)
      unparsed.push({
        path,
        line: block.header.line,
        reason: `test ${displayName(owner.name)}.${displayName(block.name)} exceeds the per-test item read bound (${maxItems}), so its outcomes cannot be read`,
        scope,
      });
    else facts.push(fact);
  }

  if (remaining.length)
    unparsed.push({
      path,
      line: exhaustedAt,
      reason: "remaining tests exceed the per-file read bound",
      scope: { kind: "tests", testIds: remaining },
    });

  return { facts, unparsed };
}

function uniqueUnread(entries: UnparsedTest[]): UnparsedTest[] {
  const notes = new Map<string, UnparsedTest>();

  for (const entry of entries) {
    const scope = entry.scope;

    const key = JSON.stringify([
      entry.path,
      entry.line,
      entry.reason,
      scope?.kind === "tests" ? "tests" : scope,
    ]);

    const existing = notes.get(key);

    if (existing?.scope?.kind === "tests" && scope?.kind === "tests")
      existing.scope.testIds = unique([
        ...existing.scope.testIds,
        ...scope.testIds,
      ]);
    else notes.set(key, entry);
  }

  return [...notes.values()];
}

export function readUnittest(
  path: string,
  source: string,
  maxItems = Number.POSITIVE_INFINITY,
  localModule: (module: string) => boolean = () => false,
): ReadUnittest {
  try {
    const statements = scanPython(source);
    const index = new PythonBlocks(statements);
    const unparsed: UnparsedTest[] = [];
    const tooManySteps: number[] = [];
    const lines = source.replace(/^\uFEFF/, "").split(/\r\n?|\n/);

    for (const statement of statements) {
      if (!runtimeTestName(statement, index)) continue;
      unparsed.push({
        path,
        line: statement.line,
        reason: "test name is built at runtime, so its test ID cannot be read",
        scope: { kind: "file" },
      });
    }

    const read = testFacts(path, lines, index, {
      maxItems,
      imported: importedHelpers(statements, index, localModule),
    });

    unparsed.push(...read.unparsed);

    return {
      parses: true,
      supportHash: supportHash(index, statements),
      supportUnits: {
        ...supportScope(index, statements, read.facts),
        ...(unparsed.length ||
        statements.some((item) =>
          /\b(super|__class__)\b|type \( self/.test(item.tokens.join(" ")),
        )
          ? { "<fallback>": { hash: "", refs: [] } }
          : {}),
      },
      facts: read.facts,
      unparsed: uniqueUnread(unparsed),
      tooManySteps,
    };
  } catch (error) {
    const problem =
      error instanceof PythonProblem
        ? error
        : new PythonProblem(
            1,
            "reader could not complete this file within its bounds",
          );

    return {
      parses: false,
      facts: [],
      tooManySteps: [],
      unparsed: [
        {
          path,
          line: problem.line,
          reason: `Python file does not parse (${problem.detail}), so its tests cannot be read`,
          scope: { kind: "file" },
        },
      ],
    };
  }
}

function assignmentName(tokens: string[]): string {
  return !tokens.includes("(") &&
    tokens.filter((token) => token === "=").length <= 1 &&
    ["=", ":"].includes(tokens[1]!)
    ? tokens[0]!
    : "<module>";
}

function moduleDecorators(block: Block): PythonStatement[] {
  return block.kind === "def" && !block.parent ? block.decorators : [];
}
