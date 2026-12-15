import type { Block, PythonBlocks } from "./unittest-blocks.js";
import { carriesTestCase, helperFor, helperName } from "./unittest-helpers.js";
import { PythonFlow } from "./unittest-flow.js";
import { helperScope, localBindings, loopScope } from "./unittest-bindings.js";
import { branchBody, PythonBranches } from "./unittest-conditions.js";
import {
  assertion,
  assertionCall,
  calls,
  codeSpan,
  driver,
  driverRead,
  literal,
  mockAssertion,
  scenarioSetup,
  target,
  waitOutcome,
  words,
  type Call,
  type Scope,
} from "./unittest-phrases.js";
import {
  PythonProblem,
  splitTokens,
  type PythonStatement,
} from "./unittest-scan.js";

export type Inspection = {
  steps: Map<string, number>;
  interactions: Set<string>;
  assertions: Map<string, number>;
  expectations: Set<string>;
  setup: Set<string>;
  stepHelpers: Record<string, string>;
  reached: Set<Block>;
  cost: number;
  unread: { line: number; reason: string }[];
  unreadOutcome: boolean;
  unreadImport: boolean;
  skipped?: string;
};

const HELPER_DEPTH = 4;

// Each test gets the same bound, including the cost of cached expansions.
const READ_BOUND = 65_536;

const may = (phrase: string) =>
  phrase.startsWith("may ") ? phrase : `may ${phrase}`;

function mayOutcome(phrase: string): string {
  if (phrase.startsWith("never reaches the failure ")) return phrase;

  const visible = phrase.replace(
    /(`+)[\s\S]*?\1|"(?:\\.|[^"\\])*"/g,
    (quoted) => " ".repeat(quoted.length),
  );

  if (/\bmay\b/.test(visible)) return phrase;

  if (/\b(?:never|does not|do not|is not|are not|not almost)\b/.test(visible))
    return `may check that ${phrase}`;

  const verbs = new Map(
    Object.entries({
      is: "be",
      are: "be",
      does: "",
      do: "",
      equals: "equal",
      equal: "equal",
      includes: "include",
      include: "include",
      reaches: "reach",
      reach: "reach",
      shows: "show",
      matches: "match",
      holds: "hold",
    }),
  );

  const relation =
    /^(raises)\b| (is|are|does|do|equals?|includes?|reaches?|shows|matches|holds)\b/.exec(
      visible,
    );

  if (!relation) return `may check that ${phrase}`;

  const replacement = relation[1]
    ? "may raise"
    : ` may ${verbs.get(relation[2]!)}`.trimEnd();

  return (
    phrase.slice(0, relation.index) +
    replacement +
    phrase.slice(relation.index + relation[0].length)
  );
}

const add = (counts: Map<string, number>, key: string, amount = 1) =>
  counts.set(key, (counts.get(key) ?? 0) + amount);

function emptyInspection(): Inspection {
  return {
    steps: new Map(),
    interactions: new Set(),
    assertions: new Map(),
    expectations: new Set(),
    setup: new Set(),
    // SAFETY: this null-prototype dictionary holds only helper names written below.
    stepHelpers: Object.create(null) as Record<string, string>,
    reached: new Set(),
    cost: 0,
    unread: [],
    unreadOutcome: false,
    unreadImport: false,
  };
}

function charge(result: Inspection, cost: number, line: number): void {
  result.cost += cost;

  if (result.cost > READ_BOUND)
    throw new PythonProblem(line, "helper expansion exceeds the read bound");
}

function merge(
  result: Inspection,
  child: Inspection,
  conditional: boolean,
): void {
  const phrase = conditional ? may : (text: string) => text;

  for (const [step, count] of child.steps) {
    const key = phrase(step);

    if (!result.steps.has(key) && Object.hasOwn(child.stepHelpers, step))
      result.stepHelpers[key] = child.stepHelpers[step]!;
    add(result.steps, key, count);
  }

  for (const [name, count] of child.assertions)
    add(result.assertions, name, count);

  for (const name of child.interactions) result.interactions.add(name);

  for (const outcome of child.expectations)
    result.expectations.add(conditional ? mayOutcome(outcome) : outcome);

  for (const setup of child.setup) result.setup.add(phrase(setup));

  for (const block of child.reached) result.reached.add(block);

  mergeUnread(result, child);

  if (!conditional && child.skipped) result.skipped = child.skipped;
}

function mergeUnread(result: Inspection, child: Inspection): void {
  for (const note of child.unread)
    if (
      !result.unread.some(
        (entry) => entry.line === note.line && entry.reason === note.reason,
      )
    )
      result.unread.push(note);

  result.unreadOutcome ||= child.unreadOutcome;
  result.unreadImport ||= child.unreadImport;
}

function recordAssertion(
  call: Call,
  scope: Scope,
  result: Inspection,
): boolean {
  const checked = assertionCall(call, scope);
  const mock = mockAssertion(call);

  if (mock) {
    if (!scope.suppressOutcomes) {
      add(result.assertions, call.name.split(".").at(-1)!);
      result.expectations.add(mock);
    }

    return true;
  }

  if (checked) call = checked;

  if (scope.suppressOutcomes && /^(?:self\.assert|self\.fail$)/.test(call.name))
    return true;

  if (call.name === "self.fail") {
    add(result.assertions, "fail");
    result.expectations.add(
      `never reaches the failure ${target(call.args[0] ?? [], scope, codeSpan(call.args[0] ?? []))}`,
    );

    return true;
  }

  if (call.name.startsWith("self.assert")) {
    add(result.assertions, call.name.slice(5));
    result.expectations.add(assertion(call, scope));

    return true;
  }

  return false;
}

function recordCall(
  call: Call,
  scope: Scope,
  result: Inspection,
  expression: boolean,
): void {
  if (recordAssertion(call, scope, result)) return;

  const parts = call.name.split(".");
  const method = parts.pop()!;

  if (!driver(parts.join("."), scope)) return;

  if (
    method.startsWith("wait_for_") &&
    expression &&
    !scope.asserting &&
    !scope.suppressOutcomes &&
    Boolean(call.args[0]?.length) &&
    call.args[0]?.[1] !== "=" &&
    !/^[+-]?\d/.test(call.args[0]?.join("") ?? "")
  ) {
    add(result.assertions, method);
    result.expectations.add(waitOutcome(method, call.args[0], scope));
  } else if (expression) recordStep(call, scope, result);
}

function recordStep(call: Call, scope: Scope, result: Inspection): void {
  const method = call.name.split(".").at(-1)!;

  const values = call.args.flatMap((arg) => {
    const value =
      literal(arg) ??
      (arg.length === 1 ? scope.values.get(arg[0]!) : undefined);

    return value === undefined ? [] : [value];
  });

  const phrase = method.startsWith("wait_for_")
    ? `waits for ${words(method.slice(9))}${call.args.length ? ` ${codeSpan(call.args.flatMap((arg, at) => (at ? [",", ...arg] : arg)))}` : ""}`
    : `${words(method) || codeSpan([method])}${values.length ? ` ${values.join(" ")}` : ""}`;

  const first = !result.steps.has(phrase);
  add(result.steps, phrase);
  result.interactions.add(method.replace(/^_+/, "") || method);

  if (scope.helper && first) result.stepHelpers[phrase] = scope.helper;
}

function bindContexts(tokens: string[], found: Call[], scope: Scope): void {
  if (tokens[0] === "with" && tokens.includes("as") && found[0]) {
    for (let at = 0; at < tokens.length; at += 1) {
      if (tokens[at] !== "as") continue;
      const binding = tokens[at + 1];

      const context = found
        .filter(
          (call) =>
            call.end <= at &&
            !found.some(
              (parent) =>
                parent !== call &&
                parent.start < call.start &&
                parent.end >= call.end,
            ),
        )
        .at(-1);

      if (binding && context) scope.contexts?.set(binding, context);
    }
  }
}

type Walk = {
  testClass: Block;
  current: Block;
  active: Set<Block>;
  result: Inspection;
};

function indirectAssertion(call: Call, scope: Scope): boolean {
  return (
    !scope.suppressOutcomes &&
    call.name !== "len" &&
    !assertionCall(call, scope) &&
    !mockAssertion(call) &&
    call.args.some((arg) => carriesTestCase(arg, scope))
  );
}

function raisesAssertionError(tokens: string[], scope: Scope): boolean {
  return (
    tokens[0] === "raise" &&
    tokens[1] === "AssertionError" &&
    !scope.suppressOutcomes
  );
}

function bindDriver(tokens: string[], scope: Scope, result: Inspection): void {
  if (tokens[1] !== "=") return;
  const value = tokens.slice(2).join("");

  const context =
    tokens.length === 5 && tokens[3] === "."
      ? scope.contexts?.get(tokens[2]!)
      : undefined;

  if (driver(value, scope) || context) scope.drivers.add(tokens[0]!);

  if (context) {
    for (const setup of scenarioSetup(context, scope)) result.setup.add(setup);
    scope.contexts?.delete(tokens[2]!);
  }

  if (!scope.unstable?.has(tokens[0]!)) {
    scope.values.set(tokens[0]!, target(tokens.slice(2), scope));

    if (driverRead(tokens.slice(2), scope)) scope.reads?.add(tokens[0]!);
  }

  scope.aliases?.set(tokens[0]!, value);

  bindDictionaryValue(tokens, scope);
}

function bindDictionaryValue(tokens: string[], scope: Scope): void {
  const dictionary =
    tokens.length === 3 ? scope.dictionaries?.get(tokens[2]!) : tokens.slice(2);

  if (dictionary?.[0] === "{") scope.dictionaries?.set(tokens[0]!, dictionary);
  else scope.dictionaries?.delete(tokens[0]!);
}

function bindDictionary(tokens: string[], scope: Scope): void {
  if (tokens[1] !== "[" || tokens[3] !== "]" || tokens[4] !== "=") return;
  const dictionary = scope.dictionaries?.get(tokens[0]!);
  const key = literal([tokens[2]!]);

  if (!dictionary || key === undefined) return;
  const entries = splitTokens(dictionary.slice(1, -1));
  const entry = [tokens[2]!, ":", ...tokens.slice(5)];
  const at = entries.findIndex((item) => literal([item[0]!]) === key);

  if (at < 0) entries.push(entry);
  else entries[at] = entry;
  scope.dictionaries?.set(tokens[0]!, [
    "{",
    ...entries.flatMap((item, index) => (index ? [",", ...item] : item)),
    "}",
  ]);
}

function invalidateDictionaries(
  tokens: string[],
  found: Call[],
  scope: Scope,
): void {
  const changed = new Set(
    found.flatMap((call) =>
      /\.(?:pop|popitem|update|clear|setdefault|__delitem__|__setitem__)$/.test(
        call.name,
      )
        ? [call.name.split(".")[0]!]
        : [],
    ),
  );

  if (tokens[0] === "del" && tokens[2] === "[") changed.add(tokens[1]!);

  for (const name of changed) {
    scope.dictionaries?.delete(name);
    scope.values.delete(name);
  }
}

function recordContext(call: Call, scope: Scope, result: Inspection): void {
  const parts = call.name.split(".");
  const receiver = parts.slice(0, -2).join(".");
  const context = scope.contexts?.get(receiver);

  if (context && driver(parts.slice(0, -1).join("."), scope)) {
    for (const setup of scenarioSetup(context, scope)) result.setup.add(setup);
    scope.contexts?.delete(receiver);
  }
}

function contextScope(
  scope: Scope,
  contexts: number[],
  statement: PythonStatement,
): Scope {
  while (statement.indent <= (contexts.at(-1) ?? -1)) contexts.pop();

  return {
    ...scope,
    suppressOutcomes: scope.suppressOutcomes || contexts.length > 0,
  };
}

// Cache only completed inspections. Keys include bindings, lexical context,
// class dispatch and the active helper chain, so cycles and depth stay bounded.
export class PythonInspector {
  private readonly cache = new Map<Block, Map<string, Inspection>>();
  private fileBudget = 1_048_576;
  private readonly sizes = new WeakMap<Block, number>();
  constructor(
    private readonly index: PythonBlocks,
    private readonly imported: (name: string, block: Block) => boolean = () =>
      false,
  ) {}

  private spend(block: Block): void {
    let size = this.sizes.get(block);

    if (size === undefined) {
      size = block.body.reduce(
        (sum, item) =>
          sum +
          item.tokens.reduce((count, token) => count + token.length + 1, 0),
        1,
      );

      const parameters = splitTokens(
        block.header.tokens.slice(
          block.header.tokens.indexOf("(") + 1,
          block.header.tokens.lastIndexOf(")"),
        ),
      ).length;

      size *= parameters + 1;
      this.sizes.set(block, size);
    }

    this.fileBudget -= size;

    if (this.fileBudget < 0)
      throw new PythonProblem(
        block.header.line,
        "helper expansion exceeds the per-file read bound",
      );
  }

  read(block: Block, testClass: Block, conditional = false): Inspection {
    const result = this.inspect(
      block,
      {
        drivers: new Set(["app"]),
        values: new Map(),
        contexts: new Map(),
        dictionaries: new Map(),
        reads: new Set(),
        testCases: new Set(["self"]),
        aliases: new Map(),
      },
      {
        current: block,
        testClass,
        active: new Set(),
        result: emptyInspection(),
      },
    );

    if (!result.assertions.size) result.unreadOutcome ||= result.unreadImport;

    if (!conditional) return result;
    const possible = emptyInspection();
    merge(possible, result, true);

    return possible;
  }

  private follow(call: Call, scope: Scope, walk: Walk): void {
    call = { ...call, name: helperName(call.name, scope) };
    const helper = helperFor(call.name, walk, this.index);

    if (!helper) {
      if (indirectAssertion(call, scope)) walk.result.unreadOutcome = true;
      walk.result.unreadImport ||= this.unreadImport(call.name, scope, walk);

      return;
    }

    if (walk.active.has(helper)) return;

    if (walk.active.size > HELPER_DEPTH) {
      this.hashReachable(helper, walk);
      walk.result.unread.push({
        line: helper.header.line,
        reason:
          "helper steps exceed the depth read bound; reachable source still enters the hash",
      });

      return;
    }

    this.spend(helper);
    const local = helperScope(helper, call, scope);

    const key = JSON.stringify([
      walk.testClass.header.line,
      [...walk.active].slice(1).map((block) => block.header.line),
      [...local.drivers].sort(),
      [...local.values].sort(),
      [...(local.decisions ?? [])].sort(),
      [...(local.contexts ?? [])],
      [...(local.dictionaries ?? [])],
      Boolean(local.suppressOutcomes),
      [...(local.reads ?? [])].sort(),
      [...(local.testCases ?? [])].sort(),
      Boolean(local.asserting),
    ]);

    const entries = this.cache.get(helper) ?? new Map<string, Inspection>();
    let child = entries.get(key);

    if (!child) {
      child = this.inspect(helper, local, walk);
      entries.set(key, child);
      this.cache.set(helper, entries);
    }

    charge(walk.result, child.cost, helper.header.line);
    walk.result.reached.add(helper);
    merge(walk.result, child, false);
  }

  private unreadImport(name: string, scope: Scope, walk: Walk): boolean {
    return !scope.suppressOutcomes && this.imported(name, walk.current);
  }

  private hashReachable(helper: Block, walk: Walk): void {
    const pending = [helper];
    const seen = new Set(walk.active);

    while (pending.length) {
      const block = pending.pop()!;

      if (seen.has(block)) continue;
      seen.add(block);
      this.spend(block);
      walk.result.reached.add(block);

      for (const statement of block.own) {
        charge(walk.result, statement.tokens.join("").length, statement.line);

        for (const call of calls(statement.tokens)) {
          const next = helperFor(
            call.name,
            { ...walk, current: block },
            this.index,
          );

          if (next) pending.push(next);
        }
      }
    }
  }

  private statement(
    statement: PythonStatement,
    scope: Scope,
    walk: Walk,
  ): void {
    const tokens = statement.tokens;
    charge(
      walk.result,
      tokens.reduce((sum, token) => sum + token.length, 0),
      statement.line,
    );

    const found = calls(tokens);

    if (raisesAssertionError(tokens, scope)) walk.result.unreadOutcome = true;

    const asserting =
      tokens[0] === "assert" ||
      found.some(
        (call) =>
          call.start === 0 &&
          Boolean(assertionCall(call, scope) || mockAssertion(call)),
      );

    if (!asserting) {
      for (const name of scope.reads ?? []) scope.values.delete(name);
    }

    scope = { ...scope, asserting };

    if (tokens[0] === "assert" && !scope.suppressOutcomes) {
      add(walk.result.assertions, "assert");
      walk.result.expectations.add(
        assertion(
          {
            name: "self.assertTrue",
            args: [splitTokens(tokens.slice(1))[0] ?? []],
            start: 0,
            end: tokens.length,
          },
          scope,
        ),
      );
    }

    invalidateDictionaries(tokens, found, scope);
    bindContexts(tokens, found, scope);

    bindDriver(tokens, scope, walk.result);
    bindDictionary(tokens, scope);

    for (const call of found) {
      const expression =
        call.start === (tokens[0] === "await" ? 1 : 0) &&
        call.end === tokens.length;

      recordCall(call, scope, walk.result, expression);
      this.follow(call, scope, walk);

      this.expectedRaise(call, scope, walk);

      for (const arg of call.args) this.argument(arg, call, scope, walk);

      recordContext(call, scope, walk.result);
    }
  }

  private argument(arg: string[], call: Call, scope: Scope, walk: Walk): void {
    if (
      carriesTestCase(arg, scope) ||
      call.name.startsWith("self.assertRaises")
    )
      return;

    if (arg[1] === "=") arg = arg.slice(2);
    const lambda = arg.indexOf("lambda");
    const name = helperName(arg.join(""), scope);

    if (lambda >= 0 || /^self\.\w+$/.test(name)) {
      const result = emptyInspection();

      const callbacks =
        lambda >= 0
          ? calls(arg.slice(arg.indexOf(":", lambda) + 1))
          : [{ name, args: [], start: 0, end: 0 }];

      for (const callback of callbacks)
        this.follow(callback, scope, { ...walk, result });
      charge(walk.result, result.cost, walk.current.header.line);

      for (const block of result.reached) walk.result.reached.add(block);
      mergeUnread(walk.result, result);

      if (result.assertions.size && !scope.suppressOutcomes)
        walk.result.unreadOutcome = true;
    } else if (arg.length === 1)
      this.follow({ name, args: [], start: 0, end: 0 }, scope, walk);
  }

  private expectedRaise(call: Call, scope: Scope, walk: Walk): void {
    if (!/^self\.assertRaises(?:Regex)?$/.test(call.name)) return;
    const offset = call.name.endsWith("Regex") ? 2 : 1;
    const callable = call.args[offset];

    if (!callable) return;

    const invoked = {
      name: callable.join(""),
      args: call.args.slice(offset + 1),
      start: 0,
      end: 0,
    };

    const local = { ...scope, suppressOutcomes: true };
    recordCall(invoked, local, walk.result, true);
    this.follow(invoked, local, walk);
  }

  private assertionContext(
    statement: PythonStatement,
    scope: Scope,
    walk: Walk,
    conditional: boolean,
  ): boolean {
    if (
      statement.tokens[0] !== "with" ||
      !calls(statement.tokens).some((call) =>
        /^self\.assert(?:Raises|Logs|Warns)/.test(call.name),
      )
    )
      return false;
    const [header = [], body = []] = splitTokens(statement.tokens, ":");
    const result = emptyInspection();
    const local = { ...walk, result };
    this.statement({ ...statement, tokens: header }, scope, local);

    if (body.length)
      this.statement(
        { ...statement, tokens: body },
        { ...scope, suppressOutcomes: true },
        local,
      );
    charge(walk.result, result.cost, statement.line);
    merge(walk.result, result, conditional);

    return true;
  }

  private literalLoop(
    statements: PythonStatement[],
    at: number,
    scope: Scope,
    walk: Walk,
  ): number | undefined {
    const statement = statements[at]!;
    const tokens = statement.tokens;

    if (
      tokens[0] !== "for" ||
      tokens[2] !== "in" ||
      !["(", "["].includes(tokens[3]!)
    )
      return undefined;
    const inline = branchBody(tokens) ?? [];

    const values = splitTokens(
      tokens.slice(4, tokens.length - inline.length - 2),
    );

    if (!values.length || values.some((value) => literal(value) === undefined))
      return undefined;
    let end = at + 1;

    while (
      end < statements.length &&
      statements[end]!.indent > statement.indent
    )
      end += 1;

    const body = inline.length
      ? [{ ...statement, tokens: inline }]
      : statements.slice(at + 1, end);

    if (
      body.some((item) =>
        item.tokens.some((token) =>
          ["continue", "break", "return"].includes(token),
        ),
      )
    )
      return undefined;

    for (const value of values) {
      const local = loopScope(scope, tokens[1]!, value, {
        ...walk.current,
        body,
      });

      const nested = { ...walk.current, own: body };
      const child = this.inspect(nested, local, walk);
      charge(walk.result, child.cost, statement.line);
      merge(walk.result, child, false);
    }

    scope.values.delete(tokens[1]!);

    return end - 1;
  }

  private contextStatements(
    statement: PythonStatement,
    scope: Scope,
    walk: Walk,
  ): string[][] {
    const tokens = statement.tokens;

    const inline =
      tokens[0] === "with" ? branchBody(["if", ...tokens.slice(1)]) : undefined;

    if (!inline?.length) return splitTokens(tokens, ";");

    this.statement(
      { ...statement, tokens: tokens.slice(0, -inline.length) },
      scope,
      walk,
    );

    return splitTokens(inline, ";");
  }

  private inspect(block: Block, scope: Scope, parent: Walk): Inspection {
    this.spend(block);
    const result = emptyInspection();

    const walk = {
      ...parent,
      current: block,
      active: new Set([...parent.active, block]),
      result,
    };

    scope.unstable = new Set();
    localBindings(block, scope);
    const branches = new PythonBranches(scope);

    const flow = new PythonFlow(block);
    const contexts: number[] = [];

    for (let at = 0; at < block.own.length; at += 1) {
      const statement = block.own[at]!;

      if (!flow.enter(statement)) continue;
      const branch = branches.enter(statement);

      if (
        ["def", "class", "async", "@", "match"].includes(statement.tokens[0]!)
      )
        continue;

      if (branch.state === false) continue;
      const conditional = branch.state === undefined || flow.possibleTail;

      const scopeAt = contextScope(branch.scope, contexts, statement);

      if (this.assertionContext(statement, scopeAt, walk, conditional)) {
        contexts.push(statement.indent);
        continue;
      }

      const loopResult = emptyInspection();

      const loop = this.literalLoop(block.own, at, scopeAt, {
        ...walk,
        result: loopResult,
      });

      if (loop !== undefined) {
        charge(result, loopResult.cost, statement.line);
        flow.observe(loopResult);
        merge(result, loopResult, conditional);
        at = loop;
        continue;
      }

      const child = emptyInspection();

      const statements = this.contextStatements(
        { ...statement, tokens: branch.body ?? statement.tokens },
        scopeAt,
        { ...walk, result: child },
      );

      for (const tokens of statements) {
        if (!flow.repeats(tokens, statement))
          this.statement({ ...statement, tokens }, scopeAt, {
            ...walk,
            result: child,
          });

        flow.observe(child);

        if (
          !flow.exit(
            tokens,
            { ...branch, statement, conditional: branch.state === undefined },
            child,
          )
        )
          continue;
        break;
      }

      charge(result, child.cost, statement.line);
      merge(result, child, conditional);

      if (flow.finished) return result;
    }

    return result;
  }
}
