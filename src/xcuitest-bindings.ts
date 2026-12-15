import type { SwiftInspection } from "./xcuitest-inspect.js";
import type { SwiftMethod } from "./xcuitest-blocks.js";
import {
  isSwiftApp,
  swiftCalls,
  swiftElement,
  swiftTarget,
  swiftCode,
  resolveSwift,
  type SwiftCall,
  type SwiftScope,
} from "./xcuitest-phrases.js";
import {
  swiftString,
  matching,
  splitSwift,
  type SwiftStatement,
  type SwiftToken,
} from "./xcuitest-scan.js";

export function swiftLiteral(tokens: SwiftToken[]): boolean {
  return (
    tokens.length === 1 &&
    (swiftString(tokens[0]!.text) !== undefined ||
      /^(?:true|false|nil|\d+(?:\.\d+)?)$/.test(tokens[0]!.text))
  );
}

function swiftBindingNames(tokens: SwiftToken[]): string[] {
  if (tokens[0]?.text === "(") {
    const close = matching(tokens).get(0);

    return close === undefined
      ? []
      : splitSwift(tokens.slice(1, close)).flatMap(swiftBindingNames);
  }

  const name = tokens[0]?.text ?? "";

  return /^[A-Za-z_]\w*$/.test(name) ? [name] : [];
}

export function swiftAssignmentTarget(
  tokens: SwiftToken[],
  scope: SwiftScope,
  declaration: boolean,
): SwiftToken[] {
  if (!declaration) return tokens;

  for (const name of swiftBindingNames(tokens)) {
    scope.shadowed.add(name);
    scope.decisions.delete(name);
    scope.values.delete(name);
  }

  return tokens[1]?.text === ":" ? tokens.slice(0, 1) : tokens;
}

export function swiftStatementsDeep(
  statements: SwiftStatement[],
): SwiftStatement[] {
  return statements.flatMap((statement) => [
    statement,
    ...swiftStatementsDeep(statement.body ?? []),
  ]);
}

// A write or a method call anywhere in the helper can invalidate a value.
const instability = new WeakMap<SwiftMethod, Set<string>>();

function writtenNames(tokens: SwiftToken[]): string[] {
  const text = tokens.map(({ text }) => text);

  const assigned = text.findIndex((item) =>
    ["=", "+=", "-=", "*=", "/="].includes(item),
  );

  const result =
    assigned < 0 || text[0] === "let" ? [] : text.slice(0, assigned);

  const loop = text.indexOf("for");

  if (loop >= 0) result.push(...text.slice(loop + 1, text.indexOf("in", loop)));

  const hasCall = text.includes("(");

  for (let at = 0; at < text.length; at += 1) {
    if (text[at - 1] === "&") result.push(text[at]!);

    if (text[at + 1] === "." && hasCall) result.push(text[at]!);
  }

  return result;
}

export function unstableSwift(method: SwiftMethod): Set<string> {
  const cached = instability.get(method);

  if (cached) return new Set(cached);

  const names = new Set(
    swiftStatementsDeep(method.statement.body ?? []).flatMap(({ tokens }) =>
      writtenNames(tokens),
    ),
  );

  instability.set(method, names);

  return new Set(names);
}

function bindLocalCallback(
  name: string,
  value: SwiftToken[],
  scope: SwiftScope,
  local: SwiftScope,
): void {
  const callback = scope.localCallbacks.get(
    value.map(({ text }) => text).join(""),
  );

  if (callback) local.localCallbacks.set(name, callback);
}

export function bindSwiftHelper(
  method: SwiftMethod,
  call: SwiftCall,
  scope: SwiftScope,
): SwiftScope {
  const local: SwiftScope = {
    source: scope.source,
    apps: new Set(["app", "self.app"]),
    values: new Map(),
    instances: new Map(),
    decisions: new Map(),
    unstable: unstableSwift(method),
    shadowed: new Set(),
    savedReads: new Set(),
    testCases: new Set(),
    callbacks: new Set(),
    localCallbacks: new Map(),
    helper: method.name,
  };

  const keywords = new Map(
    call.args
      .filter((arg) => arg[1]?.text === ":")
      .map((arg) => [arg[0]!.text, arg.slice(2)]),
  );

  const positional = call.args.filter((arg) => arg[1]?.text !== ":");
  let position = 0;

  const variadic = method.params.some((param) =>
    param
      .map(({ text }) => text)
      .join("")
      .includes("..."),
  );

  for (const param of method.params) {
    const colon = param.findIndex(({ text }) => text === ":");
    const names = param.slice(0, colon);
    const name = names.at(-1)?.text;

    if (!name) continue;
    local.shadowed.add(name);
    const label = names[0]!.text;

    const supplied =
      label === "_" ? positional[position++] : keywords.get(label);

    const equals = param.findIndex(({ text }) => text === "=");

    const value =
      supplied ?? (equals < 0 ? undefined : param.slice(equals + 1));

    if (!value || variadic) continue;

    if (isSwiftApp(value, scope)) local.apps.add(name);

    if (scope.testCases.has(value.map(({ text }) => text).join("")))
      local.testCases.add(name);

    bindLocalCallback(name, value, scope, local);

    if (local.unstable.has(name)) continue;
    local.values.set(name, resolveSwift(value, supplied ? scope : local));

    if (supplied && swiftLiteral(supplied)) local.decisions.set(name, supplied);
  }

  return local;
}

export function expireSwiftSavedReads(
  statement: SwiftStatement,
  scope: SwiftScope,
): void {
  const assertionOnly =
    !statement.body &&
    /^(?:try|await|\?)?(?:XCTAssert|XCTFail|XCTUnwrap)/.test(
      statement.tokens.map(({ text }) => text).join(""),
    );

  if (assertionOnly) return;

  for (const name of scope.savedReads) scope.values.delete(name);
  scope.savedReads.clear();
}

export function swiftAssignment(
  tokens: SwiftToken[],
  scope: SwiftScope,
  result: SwiftInspection,
): void {
  const at = tokens.findIndex(({ text }) => text === "=");

  if (at < 0) return;
  const start = ["let", "var"].includes(tokens[0]?.text ?? "") ? 1 : 0;
  const lhs = swiftAssignmentTarget(tokens.slice(start, at), scope, start > 0);

  const value = tokens
    .slice(at + 1)
    .filter(({ text }) => !["try", "await", "?"].includes(text));

  if (lhs.length === 1) {
    bindValue(lhs[0]!.text, value, scope, tokens[0]?.text === "let");
  }

  launchSetup(lhs, value, scope, result);
}

function bindValue(
  name: string,
  value: SwiftToken[],
  scope: SwiftScope,
  constant: boolean,
): void {
  scope.shadowed.add(name);
  scope.decisions.delete(name);
  scope.localCallbacks.delete(name);
  scope.instances.delete(name);
  const unwrap = swiftCalls(value).find(({ name }) => name === "XCTUnwrap");
  const bound = unwrap?.args[0] ?? resolveSwift(value, scope);
  const calls = swiftCalls(bound);

  const constructor = calls.find(
    ({ start, end }) => start === 0 && end === bound.length - 1,
  );

  if (constructor) scope.instances.set(name, bound);
  const wait = calls.some(({ name }) => name.startsWith("waitFor"));

  if (!wait) scope.values.set(name, bound);

  if (
    calls.some(({ name }) => name !== "XCUIApplication") ||
    bound.some(
      ({ text }, at) =>
        [
          "exists",
          "label",
          "value",
          "count",
          "isEnabled",
          "isHittable",
          "isSelected",
        ].includes(text) && bound[at - 1]?.text === ".",
    )
  )
    scope.savedReads.add(name);

  if (
    constant &&
    swiftElement(bound, scope)?.match(
      / (?:button|text view|text field|switch|window|menu|table|cell)$/,
    )
  )
    scope.unstable.delete(name);

  if (isSwiftApp(value, scope)) scope.apps.add(name);

  scope.testCases.delete(name);

  if (scope.testCases.has(bound.map(({ text }) => text).join("")))
    scope.testCases.add(name);
}

function launchSetup(
  lhs: SwiftToken[],
  value: SwiftToken[],
  scope: SwiftScope,
  result: SwiftInspection,
): void {
  const dot = lhs.findIndex(({ text }) => text === ".");

  if (dot < 0 || !isSwiftApp(lhs.slice(0, dot), scope)) return;
  const name = lhs[dot + 1]?.text;

  if (name === "launchArguments") {
    const args =
      value[0]?.text === "[" ? splitSwift(value.slice(1, -1)) : [value];

    result.setup.add(
      `launch arguments ${args.map((arg) => swiftTarget(arg, scope)).join(" ")}`,
    );
  }

  if (name === "launchEnvironment") {
    if (lhs[dot + 2]?.text === "[") {
      const key = swiftTarget(lhs.slice(dot + 3, -1), scope).replace(
        /^"|"$/g,
        "",
      );

      result.setup.add(
        `launch environment ${key}=${swiftTarget(value, scope).replace(/^"|"$/g, "")}`,
      );
    } else if (value[0]?.text === "[") {
      for (const entry of splitSwift(value.slice(1, -1))) {
        const pair = splitSwift(entry, ":");
        result.setup.add(
          `launch environment ${swiftTarget(pair[0] ?? [], scope).replace(/^"|"$/g, "")}=${swiftTarget(pair[1] ?? [], scope).replace(/^"|"$/g, "")}`,
        );
      }
    } else localEnvironment(value, scope, result);
  }
}

function localEnvironment(
  value: SwiftToken[],
  scope: SwiftScope,
  result: SwiftInspection,
): void {
  if (value.length === 1 && /^[A-Za-z_]\w*$/.test(value[0]!.text))
    result.setup.add(`launch environment ${swiftCode(value, scope)}`);
}
