import ts from "typescript";
import { nodeAssertBindings } from "./extract-source.js";
import { referencedFunctions } from "./script-functions.js";
import {
  bounded,
  mechanismSentence,
  conditionSource,
} from "./script-source.js";

// Named imports may be aliased. A default import is the callable assert.ok.
function importedMethods(statement: ts.Statement): [string, string][] {
  if (ts.isImportDeclaration(statement)) {
    const bound = statement.importClause?.namedBindings;

    return bound && ts.isNamedImports(bound)
      ? bound.elements.map((element) => [
          element.name.text,
          (element.propertyName ?? element.name).text,
        ])
      : [];
  }

  return ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.flatMap(requiredMethods)
    : [];
}

function requiredMethods(
  declaration: ts.VariableDeclaration,
): [string, string][] {
  if (!ts.isObjectBindingPattern(declaration.name)) return [];

  return declaration.name.elements.flatMap((element) =>
    ts.isIdentifier(element.name)
      ? [[element.name.text, (element.propertyName ?? element.name).getText()]]
      : [],
  );
}

const methods = new WeakMap<ts.SourceFile, Map<string, string>>();

function assertionMethod(call: ts.CallExpression, parts: string[]): string {
  if (parts.length > 1) return parts.at(-1) === "strict" ? "ok" : parts.at(-1)!;
  const file = call.getSourceFile();
  let index = methods.get(file);

  if (!index) {
    index = new Map();

    for (const statement of file.statements)
      for (const [local, method] of importedMethods(statement))
        index.set(local, method);
    methods.set(file, index);
  }

  const method = index.get(parts[0]!) ?? "ok";

  return method === "strict" ? "ok" : method;
}

interface AssertionPhrases {
  [method: string]: string;
}

const ASSERT_PHRASES: AssertionPhrases = {
  equal: "is",
  strictEqual: "is",
  deepEqual: "deeply equals",
  deepStrictEqual: "deeply equals",
  notEqual: "is not",
  notStrictEqual: "is not",
  notDeepEqual: "does not deeply equal",
  notDeepStrictEqual: "does not deeply equal",
  match: "matches",
  doesNotMatch: "does not match",
  rejects: "rejects",
  throws: "throws",
  doesNotReject: "does not reject",
  doesNotThrow: "does not throw",
  ok: "is truthy",
  ifError: "has no error",
};

function sourcePhrase(
  method: string,
  actual: ts.Expression,
  verb: string,
  expected: ts.Expression | undefined,
): string {
  if (method === "ok") return conditionPhrase(actual);

  const text = (node: ts.Node) => bounded(conditionSource(node), 180);

  return `${text(actual)} ${verb}${expected ? ` ${text(expected)}` : ""}`;
}

export function failureMessage(phrase: string): boolean {
  return /\b(?:not|no|never|none|without|missing|failed|cannot|unable|expected)\b|n[’']t\b|\bis unavailable\b/i.test(
    phrase,
  );
}

function requirementMessage(phrase: string): boolean {
  return /^(?:start|run|sign in|open|pass|set|install|use)\b|\b(?:needs|first|requires)\b|pass --/i.test(
    phrase,
  );
}

function humanPhrase(phrase: string): boolean {
  return !!phrase && !mechanismSentence(bounded(phrase));
}

function assertionMessage(node: ts.Expression | undefined): string {
  return node &&
    (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    ? node.text.trim()
    : "";
}

function emptyAssertion(
  actual: ts.Expression,
  expected: ts.Expression | undefined,
): boolean {
  return uninformative(actual) && (!expected || uninformative(expected));
}

export function dataAssertion(
  call: ts.CallExpression,
  parts: string[],
  includeUninformative = false,
) {
  const method = assertionMethod(call, parts);
  const verb = ASSERT_PHRASES[method];
  const actual = call.arguments[0];

  if (!verb || !actual) return undefined;
  const unary = ["ok", "ifError"].includes(method);

  const errorCheck = [
    "rejects",
    "throws",
    "doesNotReject",
    "doesNotThrow",
  ].includes(method);

  const shortMessage =
    errorCheck && call.arguments[1] && ts.isStringLiteral(call.arguments[1]);

  const message = call.arguments[unary || shortMessage ? 1 : 2];

  const phrase = assertionMessage(message);

  const expected = unary || shortMessage ? undefined : call.arguments[1];

  if (!includeUninformative && emptyAssertion(actual, expected))
    return undefined;

  return assertionPhrases({ method, actual, verb, expected, phrase });
}

function assertionPhrases(input: {
  method: string;
  actual: ts.Expression;
  verb: string;
  expected: ts.Expression | undefined;
  phrase: string;
}) {
  const { method, actual, verb, expected, phrase } = input;
  const failure = failureMessage(phrase);

  return {
    matcher: method,
    human: humanPhrase(phrase) && !failure,
    precondition:
      requirementMessage(phrase) ||
      (!phrase && method === "ok" && ts.isIdentifier(actual)),
    phrase: bounded(
      (failure ? "" : phrase) || sourcePhrase(method, actual, verb, expected),
    ),
  };
}

// A direct failure guard checks its inverse on every path that continues.
// Error messages describe failure, so they never become successful outcomes.
export function guardAssertion(node: ts.Node) {
  if (!ts.isIfStatement(node) || node.elseStatement) return undefined;

  const then = ts.isBlock(node.thenStatement)
    ? node.thenStatement.statements
    : [node.thenStatement];

  if (then.length !== 1 || !ts.isThrowStatement(then[0]!)) return undefined;
  const condition = node.expression;

  if (uninformative(condition)) return undefined;

  const text = (value: ts.Node) =>
    bounded(value.getText().replace(/\s+/g, " "), 180);

  if (
    ts.isPrefixUnaryExpression(condition) &&
    condition.operator === ts.SyntaxKind.ExclamationToken
  )
    return {
      matcher: "failure guard",
      phrase: `${text(condition.operand)} is truthy`,
    };

  if (
    ts.isBinaryExpression(condition) &&
    [
      ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsToken,
    ].includes(condition.operatorToken.kind)
  )
    return {
      matcher: "failure guard",
      phrase: `${text(condition.left)} is ${text(condition.right)}`,
    };

  return { matcher: "failure guard", phrase: `${text(condition)} is false` };
}

function checkName(node: ts.Expression | undefined): string | undefined {
  if (!node) return undefined;

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return bounded(node.text);

  if (ts.isTemplateExpression(node))
    return bounded(
      node
        .getText()
        .slice(1, -1)
        .replace(/\$\{([^}]+)\}/g, "<$1>"),
    );

  return undefined;
}

function conditionPhrase(condition: ts.Expression): string {
  if (ts.isParenthesizedExpression(condition))
    return conditionPhrase(condition.expression);

  const text = (node: ts.Node) => conditionSource(node);

  if (ts.isBinaryExpression(condition)) {
    const kind = condition.operatorToken.kind;

    if (
      kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      kind === ts.SyntaxKind.EqualsEqualsToken
    )
      return `${text(condition.left)} is ${text(condition.right)}`;

    if (
      kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
      kind === ts.SyntaxKind.ExclamationEqualsToken
    )
      return `${text(condition.left)} is not ${text(condition.right)}`;
  }

  return `${text(condition)} is truthy`;
}

// Where a check call holds its condition: `check("name", cond, detail?)`, or
// the argument before a trailing message, `check(cond, "failure")` and
// `check(entry, cond, "failure")`. Undefined when it is neither.
function conditionPosition(call: ts.CallExpression): number | undefined {
  if (checkName(call.arguments[0])) return 1;

  const last = call.arguments.length - 1;

  return last >= 1 && checkName(call.arguments[last]) ? last - 1 : undefined;
}

export function namedCheck(call: ts.CallExpression) {
  if (!ts.isIdentifier(call.expression)) return undefined;
  const first = checkName(call.arguments[0]);
  const second = call.arguments[1];

  if (!second) return undefined;

  const isCallback =
    ts.isArrowFunction(second) || ts.isFunctionExpression(second);

  if (first && isCallback) return { kind: "step" as const, phrase: first };

  const position = conditionPosition(call);

  if (position === undefined) return undefined;

  // Not a check after all: an ordinary call, so its body is still read.
  if (!enforcesCheck(call)) return undefined;
  const condition = call.arguments[position];

  if (!condition) return undefined;

  if (uninformative(condition))
    return { kind: "ignored" as const, phrase: first ?? "" };

  if (first) return { kind: "outcome" as const, phrase: first };

  return {
    kind: "outcome" as const,
    phrase: bounded(conditionPhrase(condition)),
    source: true,
  };
}

// Literal and runtime prerequisites do not assert a product outcome.
function uninformative(node: ts.Expression): boolean {
  const text = conditionSource(node);

  if (
    /^(?:true|false|null|\d+(?:\.\d+)?|["'`])/.test(text) &&
    (ts.isLiteralExpression(node) ||
      [
        ts.SyntaxKind.TrueKeyword,
        ts.SyntaxKind.FalseKeyword,
        ts.SyntaxKind.NullKeyword,
      ].includes(node.kind))
  )
    return true;

  if (ts.isParenthesizedExpression(node) || ts.isPrefixUnaryExpression(node))
    return uninformative(
      ts.isParenthesizedExpression(node) ? node.expression : node.operand,
    );

  return prerequisite(node);
}

function prerequisite(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node))
    return (
      /^(?:process\.(?:env|argv|platform)\b|Date\.now$)/.test(node.getText()) ||
      prerequisite(node.expression)
    );

  if (ts.isElementAccessExpression(node)) return prerequisite(node.expression);

  if (ts.isCallExpression(node)) return prerequisite(node.expression);

  if (ts.isIdentifier(node)) return /deadline/i.test(node.text);

  if (ts.isParenthesizedExpression(node)) return prerequisite(node.expression);

  if (ts.isPrefixUnaryExpression(node)) return prerequisite(node.operand);

  if (ts.isBinaryExpression(node)) {
    const neutral = (part: ts.Expression) =>
      prerequisite(part) ||
      ts.isLiteralExpression(part) ||
      [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(
        part.kind,
      );

    return (
      neutral(node.left) &&
      neutral(node.right) &&
      (prerequisite(node.left) || prerequisite(node.right))
    );
  }

  return false;
}

const enforced = new WeakMap<ts.Node, Map<number, boolean>>();

function parameterNames(call: ts.CallExpression, body: ts.Node): Set<string> {
  const fn = body.parent;

  if (!ts.isFunctionLike(fn)) return new Set();
  const position = conditionPosition(call) ?? 0;

  const param =
    fn.parameters[position] ??
    fn.parameters.find((item) => item.dotDotDotToken);

  return new Set(param ? param.name.getText().match(/[a-zA-Z_$][\w$]*/g) : []);
}

function readsBoolean(node: ts.Node, names: Set<string>): boolean {
  if (ts.isIdentifier(node)) {
    const key =
      (ts.isPropertyAssignment(node.parent) ||
        ts.isPropertyAccessExpression(node.parent)) &&
      node.parent.name === node;

    return !key && names.has(node.text);
  }

  return ts.forEachChild(node, (child) => readsBoolean(child, names)) ?? false;
}

function inBooleanBranch(node: ts.Node, names: Set<string>): boolean {
  for (
    let parent: ts.Node | undefined = node.parent;
    parent && !ts.isFunctionLike(parent);
    parent = parent.parent
  ) {
    if (ts.isIfStatement(parent) && readsBoolean(parent.expression, names))
      return true;

    if (
      ts.isConditionalExpression(parent) &&
      readsBoolean(parent.condition, names)
    )
      return true;

    if (
      ts.isBinaryExpression(parent) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(parent.operatorToken.kind) &&
      readsBoolean(parent.left, names)
    )
      return true;
  }

  return false;
}

function recordsBoolean(node: ts.Node, names: Set<string>): boolean {
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "push"
  )
    return (
      node.arguments.some((argument) => readsBoolean(argument, names)) ||
      inBooleanBranch(node, names)
    );

  if (
    !ts.isBinaryExpression(node) ||
    node.operatorToken.kind !== ts.SyntaxKind.EqualsToken
  )
    return false;

  return readsBoolean(node.right, names) || inBooleanBranch(node, names);
}

function enforcedBody(body: ts.Node, names: Set<string>): boolean {
  const assertions = nodeAssertBindings(body.getSourceFile());

  const visit = (node: ts.Node): boolean => {
    if (ts.isFunctionLike(node)) return false;

    if (ts.isThrowStatement(node) || recordsBoolean(node, names)) return true;

    if (ts.isCallExpression(node)) {
      const expression = node.expression;

      const root = ts.isPropertyAccessExpression(expression)
        ? expression.expression.getText()
        : expression.getText();

      if (assertions.has(root)) return true;
    }

    return ts.forEachChild(node, (child) => visit(child)) ?? false;
  };

  return visit(body);
}

function enforcesCheck(call: ts.CallExpression): boolean {
  const position = conditionPosition(call) ?? 0;

  return referencedFunctions(call.expression).some((local) => {
    let index = enforced.get(local.body);

    if (!index) {
      index = new Map();
      enforced.set(local.body, index);
    }

    if (!index.has(position))
      index.set(
        position,
        enforcedBody(local.body, parameterNames(call, local.body)),
      );

    return index.get(position)!;
  });
}

export function outcomeCheck(node: ts.Node, name: string, parts?: string[]) {
  if (ts.isIfStatement(node))
    return { name: bounded(name), condition: conditionSource(node.expression) };

  if (!ts.isCallExpression(node)) return undefined;

  if (parts) {
    const method = assertionMethod(node, parts);
    const unary = ["ok", "ifError"].includes(method);
    const args = node.arguments.slice(0, unary ? 1 : 2).map(conditionSource);

    return {
      name: bounded(name),
      condition: bounded(`assert.${method}(${args.join(", ")})`),
    };
  }

  const first = checkName(node.arguments[0]);
  const condition = node.arguments[conditionPosition(node) ?? 0];

  return (
    condition && {
      name: bounded(name || first || conditionPhrase(condition)),
      condition: conditionSource(condition),
    }
  );
}
