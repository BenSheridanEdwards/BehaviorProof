import {
  SwiftProblem,
  matching,
  splitSwift,
  swiftString,
  type SwiftToken,
} from "./xcuitest-scan.js";

export type SwiftScope = {
  source: string;
  apps: Set<string>;
  values: Map<string, SwiftToken[]>;
  instances: Map<string, SwiftToken[]>;
  decisions: Map<string, SwiftToken[]>;
  unstable: Set<string>;
  shadowed: Set<string>;
  savedReads: Set<string>;
  testCases: Set<string>;
  callbacks: Set<string>;
  localCallbacks: Map<string, Set<string>>;
  helper?: string;
};

export type SwiftCall = {
  name: string;
  receiver: SwiftToken[];
  args: SwiftToken[][];
  tokens: SwiftToken[];
  start: number;
  end: number;
};

const short = (value: string, limit = 140) =>
  value.length > limit ? value.slice(0, limit - 1) + "…" : value;

export function swiftWords(name: string): string {
  return name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .replace(/_/g, " ")
    .split(/\s+/)
    .map((word) => (/^[A-Z\d]{2,}$/.test(word) ? word : word.toLowerCase()))
    .join(" ")
    .trim();
}

export function swiftText(tokens: SwiftToken[], source: string): string {
  return tokens
    .map((token, at) => {
      const previous = tokens[at - 1];
      const gap = previous ? source.slice(previous.end, token.start) : "";

      const value = swiftString(token.text);

      const visible =
        value !== undefined && significantWhitespace(value)
          ? JSON.stringify(value).replaceAll(" ", "\\u0020")
          : token.text;

      return (previous && /\s/.test(gap) ? " " : "") + visible;
    })
    .join("");
}

export function swiftCode(tokens: SwiftToken[], scope: SwiftScope): string {
  const text = short(swiftText(tokens, scope.source)).replace(/`/g, "ˋ");

  return `\`${text || "unread expression"}\``;
}

export function resolveSwift(
  tokens: SwiftToken[],
  scope: SwiftScope,
  active = new Set<string>(),
): SwiftToken[] {
  const name = tokens.map(({ text }) => text).join("");
  const bound = scope.unstable.has(name) ? undefined : scope.values.get(name);

  if (!bound || active.has(name)) return tokens;

  return resolveSwift(bound, scope, new Set([...active, name]));
}

export function swiftCalls(tokens: SwiftToken[]): SwiftCall[] {
  if (tokens.length > 2048)
    throw new SwiftProblem(
      tokens[0]?.line ?? 1,
      "statement exceeds the token read bound (2048)",
    );
  const pairs = matching(tokens);
  const reverse = new Map([...pairs].map(([open, close]) => [close, open]));
  const calls: SwiftCall[] = [];

  for (let at = 1; at < tokens.length; at += 1) {
    if (tokens[at]!.text === "{") {
      at = pairs.get(at)!;
      continue;
    }

    if (tokens[at]!.text !== "(" || !/^[\w$]+$/.test(tokens[at - 1]!.text))
      continue;
    let start = at - 1;

    while (tokens[start - 1]?.text === ".") {
      start -= 2;

      if (["]", ")"].includes(tokens[start]?.text ?? ""))
        start = (reverse.get(start) ?? start + 1) - 1;
    }

    const close = pairs.get(at)!;
    const name = tokens[at - 1]!.text;
    calls.push({
      name,
      receiver: start === at - 1 ? [] : tokens.slice(start, at - 2),
      args: splitSwift(tokens.slice(at + 1, close)),
      tokens: tokens.slice(start, close + 1),
      start,
      end: close,
    });
  }

  return calls;
}

const elements = new Map(
  Object.entries({
    buttons: "button",
    staticTexts: "text",
    textViews: "text view",
    textFields: "text field",
    secureTextFields: "secure text field",
    switches: "switch",
    windows: "window",
    menus: "menu",
    menuItems: "menu item",
    checkBoxes: "checkbox",
    radioButtons: "radio button",
    images: "image",
    links: "link",
    tables: "table",
    cells: "cell",
    dialogs: "dialog",
  }),
);

export function isSwiftApp(tokens: SwiftToken[], scope: SwiftScope): boolean {
  const text = resolveSwift(tokens, scope)
    .map(({ text }) => text)
    .join("");

  return scope.apps.has(text) || text === "XCUIApplication()";
}

export function swiftElement(
  input: SwiftToken[],
  scope: SwiftScope,
): string | undefined {
  const tokens = resolveSwift(input, scope);

  const dot = tokens.findIndex(
    (token, at) =>
      token.text === "." &&
      elements.has(tokens[at + 1]?.text ?? "") &&
      isSwiftApp(tokens.slice(0, at), scope),
  );

  if (dot < 0) return undefined;
  const kind = elements.get(tokens[dot + 1]?.text ?? "");

  if (!kind) return undefined;
  const tail = tokens.slice(dot + 2);

  if (!tail.length) return `${kind}s`;

  if (tail[0]?.text === "[") {
    const close = matching(tail).get(0)!;
    const label = swiftTarget(tail.slice(1, close), scope);

    const rest = tail
      .slice(close + 1)
      .map(({ text }) => text)
      .join("");

    if (!rest) return `the ${label} ${kind}`;

    if (rest === ".exists") return `the ${label} ${kind} is shown`;

    if (rest === ".value") return `the ${label} ${kind} value`;

    if (rest === ".label") return `the ${label} ${kind} label`;
  }

  const rest = tail.map(({ text }) => text).join("");

  const phrases = new Map([
    [".count", `the number of ${kind}s`],
    [".firstMatch", `the first ${kind}`],
    [".firstMatch.value", `the first ${kind} value`],
    [".firstMatch.exists", `the first ${kind} is shown`],
  ]);

  return phrases.get(rest);
}

export function swiftLocator(
  input: SwiftToken[],
  scope: SwiftScope,
): string | undefined {
  const element = swiftElement(input, scope)
    ?.replace(/ is shown$/, "")
    .replace(/^the /, "");

  if (!element) return undefined;

  const kind = [...elements.values()]
    .sort((left, right) => right.length - left.length)
    .find((name) => element.endsWith(` ${name}`));

  return kind ? `${kind} ${element.slice(0, -(kind.length + 1))}` : element;
}

export function swiftTarget(input: SwiftToken[], scope: SwiftScope): string {
  const tokens = resolveSwift(input, scope);

  if (tokens.length === 1) {
    const value = swiftString(tokens[0]?.text);

    if (value !== undefined) return swiftLiteralText(short(value));

    if (/^(?:-?\d+(?:\.\d+)?|true|false|nil)$/.test(tokens[0]!.text))
      return tokens[0]!.text;
  }

  return swiftElement(tokens, scope) ?? swiftCode(input, scope);
}

function swiftLiteralText(value: string): string {
  if (value === " ") return "one space";

  if (value === "  ") return "two spaces";

  if (significantWhitespace(value))
    return `\`${JSON.stringify(value).replaceAll(" ", "\\u0020").replaceAll("`", "ˋ")}\``;

  return JSON.stringify(value);
}

function significantWhitespace(value: string): boolean {
  return /^\s|\s$| {2}|[\t\r\n]/.test(value);
}

function trueOutcome(tokens: SwiftToken[], scope: SwiftScope): string {
  tokens = resolveSwift(tokens, scope);
  const parts = splitSwift(tokens, "||");

  if (parts.length > 1) {
    const phrases = parts.map((part) => swiftTarget(part, scope));

    const labels = phrases.map(
      (phrase) => /^the (.+) text is shown$/.exec(phrase)?.[1],
    );

    if (labels.every(Boolean))
      return `the ${labels.join(" or ")} text is shown`;

    return phrases.join(" or ");
  }

  const wait = swiftCalls(tokens).find(
    ({ name, start, end }) =>
      /^waitFor(?:Non)?Existence$/.test(name) &&
      start === 0 &&
      end === tokens.length - 1,
  );

  if (wait) return waitPhrase(wait, scope);
  const phrase = swiftTarget(tokens, scope);

  if (phrase.endsWith(" is shown")) return phrase;

  return `${phrase} is true`;
}

export function waitPhrase(call: SwiftCall, scope: SwiftScope): string {
  const element = swiftElement(call.receiver, scope);

  return element
    ? `${element} ${call.name === "waitForNonExistence" ? "disappears" : "appears"}`
    : `${swiftCode(call.tokens, scope)} succeeds`;
}

export function swiftAssertion(call: SwiftCall, scope: SwiftScope): string {
  const first = call.args[0] ?? [];
  const [left, right] = comparisonSides(call, scope);

  if (call.name === "XCTFail")
    return `never reaches the failure${first.length ? ` ${left}` : ""}`;

  if (call.name === "XCTAssertThrowsError")
    return `${swiftCode(first, scope)} throws an error`;

  if (call.name === "XCTAssertTrue" || call.name === "XCTAssert")
    return trueOutcome(first, scope);

  if (call.name === "XCTAssertFalse") {
    const phrase = trueOutcome(first, scope);

    return phrase.endsWith(" is shown")
      ? phrase.replace(/ is shown$/, " is not shown")
      : `${left} is false`;
  }

  const comparisons = new Map(
    Object.entries({
      XCTAssertEqual: "equals",
      XCTAssertNotEqual: "does not equal",
      XCTAssertGreaterThan: "is greater than",
      XCTAssertGreaterThanOrEqual: "is at least",
      XCTAssertLessThan: "is less than",
      XCTAssertLessThanOrEqual: "is at most",
    }),
  );

  const relation = comparisons.get(call.name);

  if (relation && call.args.length >= 2) return `${left} ${relation} ${right}`;

  if (["XCTAssertNotNil", "XCTUnwrap"].includes(call.name))
    return `${left} is not nil`;

  if (call.name === "XCTAssertNil") return `${left} is nil`;

  // Messages cannot stand in for a checked outcome.
  const expression =
    call.name === "XCTFail" ? "" : swiftText(first, scope.source);

  return `\`${short(`${call.name}(${expression})`).replace(/`/g, "ˋ")}\``;
}

function comparisonSides(call: SwiftCall, scope: SwiftScope): [string, string] {
  const first = call.args[0] ?? [];
  const second = call.args[1] ?? [];
  const left = swiftTarget(first, scope);
  const right = swiftTarget(second, scope);

  const different =
    swiftText(first, scope.source) !== swiftText(second, scope.source);

  return [left, right === left && different ? swiftCode(second, scope) : right];
}

function isElementStateWait(call: SwiftCall): boolean {
  const labels = call.args
    .map((arg) => (arg[1]?.text === ":" ? arg[0]?.text : ""))
    .join(",");

  return (
    call.name === "wait" &&
    labels === "for,toEqual,timeout" &&
    call.args[0]?.[2]?.text === "\\"
  );
}

export function swiftInteraction(
  call: SwiftCall,
  scope: SwiftScope,
): string | undefined {
  const element =
    swiftElement(call.receiver, scope) ??
    (isSwiftApp(call.receiver, scope) ? "the app" : undefined);

  if (!element) return undefined;
  const value = swiftTarget(call.args[0] ?? [], scope);

  if (call.name === "typeText") return `type ${value} into ${element}`;

  if (call.name === "typeKey")
    return `type key ${call.args.map((arg) => swiftTarget(arg[1]?.text === ":" ? arg.slice(2) : arg, scope)).join(" with ")} into ${element}`;

  if (call.name === "press")
    return `press ${element} for ${swiftTarget(call.args[0]?.slice(2) ?? [], scope)} seconds`;

  if (/^waitFor(?:Non)?Existence$/.test(call.name) || isElementStateWait(call))
    return `wait for ${element}`;

  const actions = new Map(
    Object.entries({
      click: "click",
      tap: "tap",
      doubleClick: "double click",
      doubleTap: "double tap",
      swipeUp: "swipe up on",
      swipeDown: "swipe down on",
      swipeLeft: "swipe left on",
      swipeRight: "swipe right on",
    }),
  );

  const action = actions.get(call.name);

  return action ? `${action} ${element}` : undefined;
}

export function swiftMay(phrase: string): string {
  const hidden = phrase.replace(/`[^`]*`|"(?:\\.|[^"\\])*"/g, (part) =>
    " ".repeat(part.length),
  );

  if (/\bmay\b/.test(hidden)) return phrase;

  if (/\bis not\b|\bdoes not\b/.test(hidden)) return `may check that ${phrase}`;
  const verb = /\b(is|appears|equals|does)\b/.exec(hidden);

  if (!verb) return `may check ${phrase}`;

  const base = new Map([
    ["is", "be"],
    ["appears", "appear"],
    ["equals", "equal"],
    ["does", ""],
  ]);

  return (
    phrase.slice(0, verb.index) +
    `may ${base.get(verb[0])}`.trimEnd() +
    phrase.slice(verb.index + verb[0].length)
  );
}

function argumentLabel(tokens: SwiftToken[]): string | undefined {
  return tokens[1]?.text === ":" ? tokens[0]?.text : undefined;
}

export function isSwiftExpectationWait(call: SwiftCall): boolean {
  const receiver = call.receiver.map(({ text }) => text).join("");

  if (receiver && receiver !== "self") return false;

  if (call.name === "waitForExpectations") return true;
  const first = call.args[0] ?? [];

  if (call.name === "fulfillment") return first[0]?.text === "of";

  if (call.name !== "wait" || argumentLabel(first) !== "for") return false;

  return (
    first[2]?.text === "[" &&
    matching(first).get(2) === first.length - 1 &&
    argumentLabel(call.args[1] ?? []) === "timeout"
  );
}
