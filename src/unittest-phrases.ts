import { splitTokens, stringValue } from "./unittest-scan.js";

export type Call = {
  name: string;
  args: string[][];
  start: number;
  end: number;
};

export type Scope = {
  drivers: Set<string>;
  values: Map<string, string>;
  helper?: string;
  decisions?: Map<string, string>;
  unstable?: Set<string>;
  contexts?: Map<string, Call>;
  dictionaries?: Map<string, string[]>;
  reads?: Set<string>;
  suppressOutcomes?: boolean;
  asserting?: boolean;
  testCases?: Set<string>;
  aliases?: Map<string, string>;
};

// Raw names still feed identity. Names inside explanations are display text.
export const displayName = (name: string) =>
  name.length > 120 ? `${name.slice(0, 119)}…` : name;

export const words = (name: string) =>
  name
    .replace(/^_+/, "")
    .replace(/([A-Z][A-Z0-9]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[_ ]+/)
    .map((part) => (/^[A-Z][A-Z0-9]+$/.test(part) ? part : part.toLowerCase()))
    .join(" ")
    .trim();

// Keep tokens separate, including comprehension keywords. Strings stay intact.
function codeText(tokens: string[]): string {
  let text = "";
  tokens.forEach((token, index) => {
    const previous = tokens[index - 1] ?? "";

    const tight =
      !index ||
      [")", "]", "}", ",", ":", "."].includes(token) ||
      ["(", "[", "{", "."].includes(previous) ||
      (token === "(" &&
        /^[\w)]+$/.test(previous) &&
        !["for", "in", "if", "not"].includes(previous)) ||
      (token === "[" &&
        /^[\w)\]]+$/.test(previous) &&
        !["in", "for"].includes(previous));

    text += `${tight ? "" : " "}${token}`;
  });

  return text;
}

export function codeSpan(tokens: string[]): string {
  const text = codeText(tokens.map(visibleString)).replace(/\s*\n\s*/g, " ");
  const short = text.length > 120 ? `${text.slice(0, 119)}…` : text;

  const delimiter = "`".repeat(
    Math.max(0, ...[...short.matchAll(/`+/g)].map((match) => match[0].length)) +
      1,
  );

  return `${delimiter}${short}${delimiter}`;
}

function visibleString(token: string): string {
  const value = stringValue(token);

  return value !== undefined && / {2,}|[\t\r\n]/.test(value)
    ? JSON.stringify(value).replace(/ {2,}/g, (run) =>
        "\\u0020".repeat(run.length),
      )
    : token;
}

function superCall(tokens: string[], start: number, open: number): number {
  return tokens[start] === "super" &&
    tokens[open + 1] === ")" &&
    tokens[open + 2] === "."
    ? open + 4
    : open;
}

function lambdaBodies(tokens: string[]): Set<number> {
  const deferred = new Set<number>();

  for (let at = 0; at < tokens.length; at += 1) {
    if (tokens[at] !== "lambda") continue;
    let depth = 0;
    let body = false;

    for (let end = at + 1; end < tokens.length; end += 1) {
      const token = tokens[end]!;

      if (body && depth === 0 && [",", ")", "]", "}"].includes(token)) break;

      if (body) deferred.add(end);

      if (token === ":" && depth === 0) body = true;

      if (["(", "[", "{"].includes(token)) depth += 1;

      if ([")", "]", "}"].includes(token)) depth -= 1;
    }
  }

  return deferred;
}

export function calls(tokens: string[]): Call[] {
  const found: Call[] = [];
  const deferred = lambdaBodies(tokens);

  for (let start = 0; start < tokens.length; start += 1) {
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(tokens[start]!)) continue;

    if (
      deferred.has(start) ||
      tokens[start - 1] === "." ||
      ["with", "if", "for", "while", "match", "case", "lambda"].includes(
        tokens[start]!,
      )
    )
      continue;
    let open = start + 1;

    while (tokens[open] === "." && tokens[open + 1]) open += 2;

    open = superCall(tokens, start, open);

    if (tokens[open] !== "(") continue;
    let depth = 1;
    let end = open + 1;

    while (end < tokens.length && depth) {
      if (tokens[end] === "(") depth += 1;

      if (tokens[end] === ")") depth -= 1;
      end += 1;
    }

    found.push({
      name: tokens.slice(start, open).join(""),
      args: splitTokens(tokens.slice(open + 1, end - 1)),
      start,
      end,
    });
  }

  return found;
}

export function driver(name: string, scope: Scope): boolean {
  return (
    name === "self.app" || name.endsWith(".app") || scope.drivers.has(name)
  );
}

export function driverRead(tokens: string[], scope: Scope): boolean {
  return (
    Boolean(tokens.length === 1 && scope.reads?.has(tokens[0]!)) ||
    calls(tokens).some((call) =>
      driver(call.name.split(".").slice(0, -1).join("."), scope),
    )
  );
}

export function literal(tokens: string[]): string | undefined {
  if (tokens[0] === "(" && tokens.at(-1) === ")") {
    const inner = literal(tokens.slice(1, -1));

    if (inner !== undefined) return inner;
  }

  if (
    tokens.length &&
    tokens.every(
      (token) =>
        !/^[rubf]*b[rubf]*['"]/i.test(token) &&
        stringValue(token) !== undefined,
    )
  )
    return JSON.stringify(tokens.map((token) => stringValue(token)!).join(""));

  if (
    tokens.length === 1 &&
    /^(?:\d+(?:\.\d+)?|True|False|None)$/.test(tokens[0]!)
  )
    return tokens[0];

  if (["[]", "{}"].includes(tokens.join(""))) return tokens.join("");

  return undefined;
}

function subscript(read: string, tokens: string[]): string | undefined {
  let result = read;
  let tail = tokens;

  if (tail.slice(0, 4).join("") === "[-1]") {
    result = `last ${read.replace(/s$/, "")}`;
    tail = tail.slice(4);
  }

  while (tail[0] === "[" && tail[2] === "]") {
    const key = stringValue(tail[1]);

    if (key === undefined) return undefined;
    result += ` ${key}`;
    tail = tail.slice(3);
  }

  return tail.length ? undefined : result;
}

function callTarget(tokens: string[], scope: Scope): string | undefined {
  const found = calls(tokens);
  const call = found[0];

  if (!call || call.start !== 0) return undefined;
  const parts = call.name.split(".");
  const method = parts.pop()!;
  const receiver = parts.join(".");

  if (
    method === "count" &&
    call.end === tokens.length &&
    literal(call.args[0] ?? []) !== undefined
  ) {
    const read = target(
      parts.flatMap((part, index) => (index ? [".", part] : [part])),
      scope,
    );

    return `count of ${literal(call.args[0]!)} in ${read}`;
  }

  if (!driver(receiver, scope) && !receiver.endsWith(".mock")) return undefined;

  if (method.startsWith("wait_for_")) return codeSpan(tokens);

  const read = [
    ...(receiver.endsWith(".mock") ? ["mock"] : []),
    words(method),
  ].join(" ");

  return call.end === tokens.length
    ? read
    : subscript(read, tokens.slice(call.end));
}

function nameTarget(name: string, scope: Scope, fallback: string): string {
  const bound = scope.values.get(name);

  return bound === "the asserted value" ? fallback : bound || codeSpan([name]);
}

function expressionTarget(tokens: string[], scope: Scope): string | undefined {
  const read = calls(tokens)[0];

  if (
    read?.name === "len" &&
    read.start === 0 &&
    read.end === tokens.length &&
    read.args.length === 1
  )
    return `the number of ${target(read.args[0]!, scope, codeSpan(read.args[0]!)).replace(/^wait for /, "")}`;

  const container =
    ["[", "(", "{"].includes(tokens[0]!) &&
    !tokens.some((token) => ["for", "lambda"].includes(token));

  const member =
    tokens.length >= 3 &&
    tokens.every((token, index) =>
      index % 2 ? token === "." : /^[\w]+$/.test(token),
    );

  return container || member ? codeSpan(tokens) : undefined;
}

export function target(
  tokens: string[],
  scope: Scope,
  fallback = "the asserted value",
): string {
  const value = literal(tokens);

  if (value !== undefined) return whitespaceLiteral(value);

  if (tokens.length === 1 && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(tokens[0]!))
    return nameTarget(tokens[0]!, scope, fallback);

  const expression = expressionTarget(tokens, scope);

  if (expression) return expression;

  // Joining spoken lines is a common read. Other expressions stay unnamed;
  // their token stream lacks whitespace and cannot faithfully render code.
  if (
    tokens.length > 4 &&
    stringValue(tokens[0]) !== undefined &&
    tokens[1] === "." &&
    tokens[2] === "join" &&
    tokens[3] === "(" &&
    tokens.at(-1) === ")"
  )
    return callTarget(tokens.slice(4, -1), scope) ?? fallback;

  return callTarget(tokens, scope) || fallback;
}

// Escape significant whitespace before shared Markdown rendering folds it.
function whitespaceLiteral(value: string): string {
  if (value === '" "') return "one space";

  if (value === '"  "') return "two spaces";

  if (/ {2,}|\\[tnr]/.test(value))
    return codeSpan([
      value.replace(/ {2,}/g, (run) => "\\u0020".repeat(run.length)),
    ]);

  return value;
}

function plural(subject: string): boolean {
  if (subject.startsWith("count of ") || subject.startsWith("the number of "))
    return false;

  return /(?:lines|requests|states|events|surfaces|words|values|items|results|targets|\[\])$/.test(
    subject,
  );
}

function agree(relation: string, subject: string): string {
  if (!plural(subject)) return relation;

  return relation
    .replace(/^is\b/, "are")
    .replace(/^does\b/, "do")
    .replace(/equals\b/, "equal")
    .replace(/^matches\b/, "match")
    .replace(/^includes\b/, "include")
    .replace(/^reaches\b/, "reach");
}

const RELATIONS = new Map(
  Object.entries({
    Equal: "equals",
    NotEqual: "does not equal",
    True: "is true",
    False: "is false",
    IsNone: "is None",
    IsNotNone: "is not None",
    Less: "is less than",
    LessEqual: "is at most",
    Greater: "is greater than",
    GreaterEqual: "is at least",
    AlmostEqual: "almost equals",
    NotAlmostEqual: "does not almost equal",
    Is: "is",
    IsNot: "is not",
    Regex: "matches",
    NotRegex: "does not match",
  }),
);

function argumentCode(value: string, tokens: string[]): string {
  return ["the asserted value", "the expected value"].includes(value) &&
    tokens.length
    ? codeSpan(tokens)
    : value;
}

function distinctTarget(value: string, tokens: string[], scope: Scope): string {
  return tokens.length === 1 && scope.values.has(tokens[0]!)
    ? codeSpan(tokens)
    : value;
}

function ungroupBoolean(tokens: string[]): string[] {
  while (tokens[0] === "(" && tokens.at(-1) === ")") {
    let depth = 0;

    const end = tokens.findIndex((token) => {
      if (token === "(") depth += 1;

      if (token === ")") depth -= 1;

      return depth === 0;
    });

    if (end !== tokens.length - 1) break;
    tokens = tokens.slice(1, -1);
  }

  return tokens;
}

function subscriptArgument(input: string[]): boolean {
  const tokens = ungroupBoolean(input);

  if (tokens.at(-1) !== "]") return false;
  let depth = 0;

  for (let at = tokens.length - 1; at >= 0; at -= 1) {
    if (tokens[at] === "]") depth += 1;

    if (tokens[at] === "[") depth -= 1;

    if (depth === 0) return at > 0 && subscriptReceiver(tokens.slice(0, at));
  }

  return false;
}

function subscriptReceiver(tokens: string[]): boolean {
  let depth = 0;

  return tokens.every((token) => {
    if (["(", "[", "{"].includes(token)) depth += 1;

    if ([")", "]", "}"].includes(token)) depth -= 1;

    return (
      depth !== 0 ||
      (/^(?:[\w]+|\.|\)|\])$/.test(token) &&
        !["and", "or", "not", "in", "is"].includes(token))
    );
  });
}

function assertionRelation(
  name: string,
  first: string[],
  scope: Scope,
): string | undefined {
  if (name !== "True" && name !== "False") return RELATIONS.get(name);
  const tokens = ungroupBoolean(first);
  const read = calls(tokens)[0];

  if (
    read?.name === "len" &&
    read.start === 0 &&
    read.end === tokens.length &&
    read.args.length === 1
  )
    return name === "True" ? "is not zero" : "is zero";

  // Opaque dictionaries can hold booleans. Only name a non-empty product
  // value when capture can describe the subscript as a product read.
  if (
    subscriptArgument(tokens) &&
    target(tokens, scope) !== "the asserted value"
  )
    return name === "True" ? "is set and not empty" : "is empty or unset";

  return RELATIONS.get(name);
}

export function assertion(call: Call, scope: Scope): string {
  const name = call.name.slice("self.assert".length);
  const [first = [], second = []] = call.args;
  let left = target(first, scope);
  let right = target(second, scope, "the expected value");

  if (left === right) {
    left = distinctTarget(left, first, scope);
    right = distinctTarget(right, second, scope);
  }

  left = argumentCode(left, first);
  right = argumentCode(right, second);

  if (name === "In" || name === "NotIn")
    return `${right} ${agree(name === "In" ? "includes" : "does not include", right)} ${left}`;

  if (name === "Raises" || name === "RaisesRegex")
    return `raises ${left}${name === "RaisesRegex" ? ` matching ${right}` : ""}`;
  const relation = assertionRelation(name, first, scope);

  if (!relation) return `${words(name)} assertion holds`;
  const unary = ["True", "False", "IsNone", "IsNotNone"].includes(name);

  return `${left} ${agree(relation, left)}${unary ? "" : ` ${right}`}`;
}

export function assertionCall(call: Call, scope: Scope): Call | undefined {
  const parts = call.name.split(".");
  const method = parts.pop()!;
  const receiver = parts.join(".");

  return (receiver === "self" || scope.testCases?.has(receiver)) &&
    /^(?:assert[A-Z]|fail$)/.test(method)
    ? { ...call, name: `self.${method}` }
    : undefined;
}

export function mockAssertion(call: Call): string | undefined {
  const parts = call.name.split(".");
  const method = parts.pop()!;

  const receiver = codeSpan(
    parts.flatMap((part, i) => (i ? [".", part] : [part])),
  );

  const args =
    call.args.map((arg) => literal(arg) ?? codeSpan(arg)).join(", ") ||
    "no arguments";

  switch (method) {
    case "assert_called_once":
      return `${receiver} was called once`;
    case "assert_called_once_with":
      return `${receiver} was called once with ${args}`;
    case "assert_called":
      return `${receiver} was called`;
    case "assert_not_called":
      return `${receiver} was not called`;
    case "assert_called_with":
      return `${receiver} was called with ${args}`;
    default:
      return method.startsWith("assert_")
        ? `${parts.join(".") === "self" ? words(method.slice(7)) : codeSpan([call.name])} assertion holds`
        : undefined;
  }
}

function shortValue(tokens: string[], scope: Scope): string | undefined {
  const bound = tokens.length === 1 ? scope.values.get(tokens[0]!) : undefined;
  const input = bound ? [bound] : tokens;
  const value = literal(input);

  if (value === undefined) return undefined;

  const text = input.every((token) => stringValue(token) !== undefined)
    ? input.map((token) => stringValue(token)!).join("")
    : value;

  if (!text.length) return '""';

  if (/ {2,}|[\t\r\n]|^ $/.test(text))
    return whitespaceLiteral(JSON.stringify(text));

  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

function dictionarySetup(
  key: string,
  tokens: string[],
  scope: Scope,
): string[] {
  const label =
    key === "env_overrides" ? "env" : words(key).replace(/ overrides$/, "");

  return splitTokens(tokens.slice(1, -1)).flatMap((entry) => {
    const name = entry[1] === ":" ? stringValue(entry[0]) : undefined;

    if (name === undefined) return [];

    const value = shortValue(entry.slice(2), scope);

    return [`${label} ${name}${value === undefined ? "" : `=${value}`}`];
  });
}

export function scenarioSetup(
  call: Call,
  scope: Scope = { drivers: new Set(), values: new Map() },
): string[] {
  const first = call.args[0];

  const positional = first?.length && first[1] !== "=";

  const setup = [
    positional
      ? `scenario ${target(first, scope, codeSpan(first))}`
      : `scenario ${codeSpan([call.name, "(", ")"])}`,
  ];

  for (const arg of call.args) {
    if (arg[1] !== "=") continue;
    const key = arg[0]!;
    const raw = arg.slice(2);

    const value =
      raw.length === 1 ? (scope.dictionaries?.get(raw[0]!) ?? raw) : raw;

    if (/^[A-Z][A-Z0-9_]+$/.test(key))
      setup.push(`env ${key}=${shortValue(value, scope) ?? codeSpan(value)}`);
    else if (value[0] === "{" && value.at(-1) === "}")
      setup.push(...dictionarySetup(key, value, scope));
    else setup.push(`${words(key)} ${target(value, scope, codeSpan(value))}`);
  }

  return setup;
}

export function waitOutcome(
  method: string,
  argument: string[] | undefined,
  scope: Scope,
): string {
  const subject = words(method.slice(9)) || "the expected condition";

  const value = argument?.[1] === "=" ? undefined : argument;

  if (!value?.length) return `${subject} ${agree("is reached", subject)}`;
  const relation = method === "wait_for_log" ? "shows" : "reaches";

  return `${subject} ${agree(relation, subject)} ${target(value, scope, "the expected value")}`;
}
