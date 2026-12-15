import { literal, type Scope } from "./unittest-phrases.js";
import { splitTokens, type PythonStatement } from "./unittest-scan.js";

type Decision = boolean | undefined;

type ConditionValue = {
  kind: "string" | "number" | "singleton" | "container";
  canonical: string;
  truth: boolean;
};

const both = (left: Decision, right: Decision): Decision =>
  left === false || right === false ? false : left && right;

function ungroup(tokens: string[]): string[] {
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

// Escapes outside the reader's literal subset cannot prove a condition.
export function conditionLiteral(tokens: string[]): string | undefined {
  return tokens.some((token) => token.includes("\\"))
    ? undefined
    : literal(tokens);
}

function value(tokens: string[], scope: Scope): ConditionValue | undefined {
  tokens = ungroup(tokens);

  const bound =
    tokens.length === 1 ? scope.decisions?.get(tokens[0]!) : undefined;

  const text = bound ?? conditionLiteral(tokens);

  if (text === undefined) return undefined;

  // SAFETY: literal() writes quoted values with JSON.stringify, including bound arguments.
  const string = text.startsWith('"')
    ? (JSON.parse(text) as string)
    : undefined;

  if (string !== undefined)
    return { kind: "string", canonical: string, truth: Boolean(string) };

  if (["None", "True", "False"].includes(text))
    return {
      kind: "singleton",
      canonical: text === "True" ? "1" : text === "False" ? "0" : "None",
      truth: text === "True",
    };

  if (/^\d+(?:\.\d+)?$/.test(text))
    return {
      kind: "number",
      canonical: String(Number(text)),
      truth: Number(text) !== 0,
    };

  if (["[]", "{}"].includes(text))
    return { kind: "container", canonical: text, truth: false };

  return undefined;
}

function comparison(tokens: string[], scope: Scope): Decision {
  for (const operator of ["==", "!=", "is"]) {
    const sides = splitTokens(tokens, operator);

    if (sides.length !== 2) continue;
    const left = value(sides[0]!, scope);
    const right = value(sides[1]!, scope);

    if (!left || !right) return undefined;
    const sameKind = left.kind === right.kind;

    const numeric = [left.kind, right.kind].every((kind) =>
      ["number", "singleton"].includes(kind),
    );

    const equal = (sameKind || numeric) && left.canonical === right.canonical;

    if (operator !== "is") return operator === "!=" ? !equal : equal;

    if (left.kind === "singleton" || right.kind === "singleton")
      return sameKind && equal;

    // Equal strings and numbers can have different object identities in Python.
    return equal ? undefined : false;
  }

  return value(tokens, scope)?.truth;
}

// Only conditions whose operands are all literal-bound are decided here.
export function condition(input: string[], scope: Scope, depth = 0): Decision {
  if (depth > 64) return undefined;
  const tokens = ungroup(input);

  for (const operator of ["or", "and"]) {
    const parts = splitTokens(tokens, operator);

    if (parts.length < 2) continue;
    const decisions = parts.map((part) => condition(part, scope, depth + 1));

    if (decisions.includes(undefined)) return undefined;

    return operator === "or"
      ? decisions.includes(true)
      : decisions.every(Boolean);
  }

  if (tokens[0] === "not") {
    const result = condition(tokens.slice(1), scope, depth + 1);

    return result === undefined ? undefined : !result;
  }

  return comparison(tokens, scope);
}

export function branchBody(tokens: string[]): string[] | undefined {
  if (
    ![
      "if",
      "elif",
      "else",
      "for",
      "while",
      "try",
      "except",
      "finally",
      "match",
      "case",
    ].includes(tokens[0]!)
  )
    return undefined;
  let depth = 0;

  const boundary = tokens.findIndex((token) => {
    if (["(", "[", "{"].includes(token)) depth += 1;

    if ([")", "]", "}"].includes(token)) depth -= 1;

    return token === ":" && depth === 0;
  });

  return boundary < 0 ? undefined : tokens.slice(boundary + 1);
}

function copyScope(scope: Scope): Scope {
  return {
    ...scope,
    drivers: new Set(scope.drivers),
    values: new Map(scope.values),
    decisions: new Map(scope.decisions),
    contexts: new Map(scope.contexts),
    dictionaries: new Map(scope.dictionaries),
  };
}

type Branch = {
  header: PythonStatement;
  indent: number;
  state: Decision;
  scope: Scope;
  parent: Scope;
};

function loopBindings(
  statement: PythonStatement,
  scope: Scope,
  state: Decision,
): void {
  if (statement.tokens[0] !== "for" || state === false) return;

  for (const name of statement.tokens.slice(
    1,
    statement.tokens.indexOf("in"),
  )) {
    scope.values.delete(name);
    scope.dictionaries?.delete(name);
  }
}

function loopState(
  statement: PythonStatement,
  body: string[],
  selected: Decision,
): Decision {
  if (statement.tokens[0] === "match") return true;

  if (statement.tokens[0] !== "for") return selected;

  const iterable = statement.tokens
    .slice(
      statement.tokens.indexOf("in") + 1,
      statement.tokens.length - body.length - 1,
    )
    .join("");

  return ["[]", "()", "{}"].includes(iterable) ? false : true;
}

// A possible branch gets its own bindings. Its writes cannot turn a later
// condition into a certainty, or add certain setup keys on the main path.
export class PythonBranches {
  private readonly stack: Branch[] = [];
  private readonly remaining = new Map<number, Decision>();
  constructor(private readonly root: Scope) {}

  private close(): void {
    const branch = this.stack.pop()!;

    if (branch.state !== undefined) return;

    for (const name of new Set([
      ...branch.scope.values.keys(),
      ...branch.parent.values.keys(),
    ]))
      if (branch.parent.values.get(name) !== branch.scope.values.get(name))
        branch.parent.values.delete(name);

    for (const name of new Set([
      ...(branch.scope.dictionaries?.keys() ?? []),
      ...(branch.parent.dictionaries?.keys() ?? []),
    ]))
      if (
        JSON.stringify(branch.parent.dictionaries?.get(name)) !==
        JSON.stringify(branch.scope.dictionaries?.get(name))
      )
        branch.parent.dictionaries?.delete(name);
  }

  private selection(
    statement: PythonStatement,
    body: string[],
    scope: Scope,
  ): Decision {
    const kind = statement.tokens[0]!;

    let selected: Decision =
      kind === "for" || kind === "finally" ? true : undefined;

    if (["if", "elif", "else"].includes(kind)) {
      const remaining =
        kind === "if" ? true : this.remaining.get(statement.indent);

      const test =
        kind === "else"
          ? true
          : condition(
              statement.tokens.slice(
                1,
                statement.tokens.length - body.length - 1,
              ),
              scope,
            );

      selected = both(remaining, test);
      this.remaining.set(
        statement.indent,
        both(remaining, test === undefined ? undefined : !test),
      );
    } else this.remaining.delete(statement.indent);

    return loopState(statement, body, selected);
  }

  enter(statement: PythonStatement) {
    while (this.stack.length && this.stack.at(-1)!.indent >= statement.indent)
      this.close();
    const parent = this.stack.at(-1);
    const scope = parent?.scope ?? this.root;
    const body = branchBody(statement.tokens);

    if (body === undefined) {
      this.remaining.delete(statement.indent);

      return {
        state: parent ? parent.state : true,
        scope,
        body,
        header: parent?.header,
      };
    }

    const selected = this.selection(statement, body, scope);
    const state = both(parent ? parent.state : true, selected);
    const local = state === undefined ? copyScope(scope) : scope;

    loopBindings(statement, local, state);

    this.stack.push({
      header: statement,
      indent: statement.indent,
      state,
      scope: local,
      parent: scope,
    });

    return { state, scope: local, body, header: statement };
  }
}
