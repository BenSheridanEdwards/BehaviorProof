import { conditionLiteral } from "./unittest-conditions.js";
import type { Block } from "./unittest-blocks.js";
import {
  codeSpan,
  calls,
  driver,
  driverRead,
  literal,
  target,
  type Call,
  type Scope,
} from "./unittest-phrases.js";
import { splitTokens } from "./unittest-scan.js";

// A write anywhere in the lexical helper, including a nested function, rules
// out substitution. Calls on a value may mutate it too.
export function writes(block: Block, name: string): boolean {
  return block.body.some(({ tokens }) =>
    splitTokens(tokens, ";").some((part) => writesName(part, name)),
  );
}

function contextTarget(tokens: string[], name: string): boolean {
  return tokens.some((token, at) => {
    if (token !== "as") return false;

    if (tokens[at + 1] !== "(") return tokens[at + 1] === name;
    let depth = 1;
    let end = at + 2;

    while (end < tokens.length && depth) {
      if (tokens[end] === "(") depth += 1;

      if (tokens[end] === ")") depth -= 1;
      end += 1;
    }

    return tokens.slice(at + 2, end - 1).includes(name);
  });
}

function writesName(tokens: string[], name: string, methods = true): boolean {
  const positions = tokens.flatMap((token, at) => (token === name ? [at] : []));

  if (!positions.length) return false;

  if (["global", "nonlocal", "del"].includes(tokens[0]!)) return true;

  if (
    positions.some(
      (at) =>
        ["as", "for"].includes(tokens[at - 1]!) || tokens[at + 1] === ":=",
    )
  )
    return true;

  if (contextTarget(tokens, name)) return true;

  if (tokens[0] === name && tokens[1] === ":") return true;
  const loop = tokens.indexOf("for");

  if (
    loop >= 0 &&
    tokens.slice(loop + 1, tokens.indexOf("in", loop)).includes(name)
  )
    return true;

  if (["def", "class", "import"].includes(tokens[0]!) && tokens[1] === name)
    return true;
  const targets = splitTokens(tokens, "=").slice(0, -1).flat();

  if (targets.includes(name)) return true;

  return (
    methods && calls(tokens).some((call) => call.name.startsWith(`${name}.`))
  );
}

function bindArgument(
  name: string,
  value: string[],
  origin: Scope,
  local: Scope,
): void {
  if (driver(value.join(""), origin)) local.drivers.add(name);
  local.values.set(name, target(value, origin, codeSpan(value)));

  if (driverRead(value, origin)) local.reads?.add(name);

  const dictionary =
    value.length === 1 ? origin.dictionaries?.get(value[0]!) : value;

  if (dictionary?.[0] === "{") local.dictionaries?.set(name, dictionary);
}

function parameters(helper: Block, call: Call): string[][] {
  const signature = splitTokens(
    helper.header.tokens.slice(
      helper.header.tokens.indexOf("(") + 1,
      helper.header.tokens.lastIndexOf(")"),
    ),
  );

  const spread =
    call.args.some((arg) => ["*", "**"].includes(arg[0]!)) ||
    signature.some(
      (param) => ["*", "**"].includes(param[0]!) && param.length > 1,
    );

  if (spread) return [];

  const method =
    helper.parent?.kind === "class" &&
    /^(?:self\.|super\(\)\.)/.test(call.name) &&
    !helper.decorators.some((item) => item.tokens.includes("staticmethod"));

  return method ? signature.slice(1) : signature;
}

type Argument = { name: string; value: string[]; supplied: boolean };

function argumentsAt(params: string[][], call: Call): Argument[] {
  const positional = call.args.filter((arg) => arg[1] !== "=");

  const keywords = new Map(
    call.args
      .filter((arg) => arg[1] === "=")
      .map((arg) => [arg[0]!, arg.slice(2)]),
  );

  let position = 0;
  let keywordOnly = false;
  const result: Argument[] = [];

  for (const param of params) {
    if (param[0] === "*") {
      keywordOnly = true;
      continue;
    }

    if (param[0] === "/") continue;
    const name = param[0]!;
    const equals = param.indexOf("=");

    const supplied =
      keywords.get(name) ?? (keywordOnly ? undefined : positional[position++]);

    const value = supplied ?? (equals >= 0 ? param.slice(equals + 1) : []);
    result.push({ name, value, supplied: supplied !== undefined });
  }

  return result;
}

function stableParameter(
  helper: Block,
  name: string,
  value: string[],
): boolean {
  return !writes(helper, name) && !["[]", "{}"].includes(literal(value) ?? "");
}

function bindTestCase(
  name: string,
  value: string[],
  origin: Scope,
  local: Scope,
): void {
  if (
    value.length === 1 &&
    (value[0] === "self" || origin.testCases?.has(value[0]!))
  )
    local.testCases?.add(name);
}

export function helperScope(helper: Block, call: Call, scope: Scope): Scope {
  const local: Scope = {
    drivers: new Set(helper.parent?.kind === "def" ? scope.drivers : ["app"]),
    values: new Map(),
    decisions: new Map(),
    contexts: new Map(),
    dictionaries: new Map(),
    helper: helper.name,
    reads: new Set(),
    testCases: new Set(["self"]),
    aliases: new Map(),
    asserting: Boolean(scope.asserting),
    suppressOutcomes: Boolean(scope.suppressOutcomes),
  };

  const params = parameters(helper, call);

  for (const { name, value, supplied } of argumentsAt(params, call)) {
    if (!value.length) continue;
    const origin = supplied ? scope : local;

    bindTestCase(name, value, origin, local);

    if (driver(value.join(""), origin)) local.drivers.add(name);

    if (!stableParameter(helper, name, value)) continue;
    bindArgument(name, value, origin, local);
    const certain = supplied ? conditionLiteral(value) : undefined;

    if (certain !== undefined) local.decisions?.set(name, certain);
  }

  // Watcher callbacks receive a driver from the caller.
  if (helper.parent?.kind === "def" && !call.args.length && params[0])
    local.drivers.add(params[0][0]!);

  return local;
}

export function loopScope(
  scope: Scope,
  name: string,
  value: string[],
  body: Block,
): Scope {
  const local = {
    ...scope,
    values: new Map(scope.values),
    decisions: new Map(scope.decisions),
  };

  local.decisions.delete(name);

  if (stableParameter(body, name, value))
    local.values.set(name, literal(value)!);
  else local.values.delete(name);

  return local;
}

export function localBindings(block: Block, scope: Scope): void {
  const statements = block.body.flatMap((item) =>
    splitTokens(item.tokens, ";").map((tokens) => ({ ...item, tokens })),
  );

  const parameters = splitTokens(
    block.header.tokens.slice(
      block.header.tokens.indexOf("(") + 1,
      block.header.tokens.lastIndexOf(")"),
    ),
  );

  for (const param of parameters)
    if (writes(block, param[0]!)) scope.unstable?.add(param[0]!);

  const mentions = new Map<string, typeof statements>();

  for (const statement of statements)
    for (const name of new Set(statement.tokens)) {
      const entries = mentions.get(name) ?? [];
      entries.push(statement);
      mentions.set(name, entries);
    }

  const assigned = new Map<string, typeof statements>();

  for (const statement of statements) {
    if (statement.tokens[1] !== "=") continue;
    const name = statement.tokens[0]!;
    const entries = assigned.get(name) ?? [];
    entries.push(statement);
    assigned.set(name, entries);
  }

  for (const [name, entries] of assigned) {
    if (entries.length > 1) {
      scope.unstable?.add(name);
      continue;
    }

    const tokens = entries[0]!.tokens;

    const other = mentions.get(name)!.filter((item) => item.tokens !== tokens);

    if (
      other.some((item) =>
        writesName(item.tokens, name, literal(tokens.slice(2)) !== undefined),
      )
    )
      scope.unstable?.add(name);
  }
}
