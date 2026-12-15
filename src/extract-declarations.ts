import ts from "typescript";

export const TEST_CALLS = new Set(["test", "it"]);
const SUITE_CALLS = new Set(["describe"]);

// Playwright modifiers that may follow `test`, `it` or `describe`. Anything
// else after them (`test.step`, `test.beforeEach`) is not a test declaration.
const MODIFIERS = new Set([
  "fail",
  "failing",
  "fixme",
  "only",
  "parallel",
  "serial",
  "skip",
  "slow",
]);

interface TestModifierReasons {
  skip: string;
  fixme: string;
  [name: string]: string;
}

export const NOT_RUNNING: TestModifierReasons = {
  skip: "marked test.skip",
  fixme: "marked test.fixme",
};

// The dotted call name, root first: `test.describe.skip` → [test, describe,
// skip]. Undefined when the callee is not a plain property chain.
export function dottedName(expression: ts.Expression): string[] | undefined {
  const parts: string[] = [];
  let node: ts.Expression = expression;

  while (ts.isPropertyAccessExpression(node)) {
    parts.unshift(node.name.text);
    node = node.expression;
  }

  if (!ts.isIdentifier(node)) return undefined;
  parts.unshift(node.text);

  return parts;
}

type TestCall = { kind: "test" | "suite"; modifiers: string[] };

// A call is a test or suite declaration only when every part after the root
// is `describe` or a known modifier, so `test.step` and `test.beforeEach`
// are correctly left alone.
export function classifyCall(expression: ts.Expression): TestCall | undefined {
  const parts = dottedName(expression);
  const root = parts?.[0];

  if (!root) return undefined;

  let kind: TestCall["kind"] | undefined = TEST_CALLS.has(root)
    ? "test"
    : SUITE_CALLS.has(root)
      ? "suite"
      : undefined;

  if (!kind) return undefined;
  const modifiers: string[] = [];

  for (const part of parts.slice(1)) {
    if (SUITE_CALLS.has(part)) kind = "suite";
    else if (MODIFIERS.has(part)) modifiers.push(part);
    else return undefined;
  }

  return { kind, modifiers };
}

export function notRunningModifier(modifiers: string[]): string | undefined {
  for (const modifier of modifiers) {
    const reason = NOT_RUNNING[modifier];

    if (reason) return reason;
  }

  return undefined;
}

const bindingCheckers = new WeakMap<ts.SourceFile, ts.TypeChecker>();

// Bind only this already-read file. No imports, libraries or disk reads.
// Every reader of a file shares this one checker, so a file binds once.
export function bindingChecker(file: ts.SourceFile): ts.TypeChecker {
  const cached = bindingCheckers.get(file);

  if (cached) return cached;

  const host: ts.CompilerHost = {
    getSourceFile: (name) => (name === file.fileName ? file : undefined),
    fileExists: (name) => name === file.fileName,
    readFile: () => undefined,
    writeFile: () => {},
    getDefaultLibFileName: () => "lib.d.ts",
    getCurrentDirectory: () => "",
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => "\n",
  };

  const checker = ts
    .createProgram(
      [file.fileName],
      { noLib: true, noResolve: true, allowJs: true, types: [] },
      host,
    )
    .getTypeChecker();

  bindingCheckers.set(file, checker);

  return checker;
}

function localConstant(node: ts.Expression): ts.Expression | undefined {
  if (ts.isParenthesizedExpression(node)) return node.expression;

  if (!ts.isIdentifier(node)) return undefined;

  const declaration = bindingChecker(node.getSourceFile()).getSymbolAtLocation(
    node,
  )?.valueDeclaration;

  return declaration &&
    ts.isVariableDeclaration(declaration) &&
    ts.isIdentifier(declaration.name) &&
    ts.isVariableDeclarationList(declaration.parent) &&
    declaration.parent.flags & ts.NodeFlags.Const
    ? declaration.initializer
    : undefined;
}

type MetadataState = {
  work: number;
  conditions: WeakMap<ts.Expression, boolean>;
  descriptions: WeakMap<ts.Expression, boolean>;
};

const metadataStates = new WeakMap<ts.SourceFile, MetadataState>();

function metadataState(node: ts.Node): MetadataState {
  const file = node.getSourceFile();
  let state = metadataStates.get(file);

  if (!state) {
    state = {
      work: 0,
      conditions: new WeakMap(),
      descriptions: new WeakMap(),
    };
    metadataStates.set(file, state);
  }

  return state;
}

function memoMetadata<T>(
  node: ts.Expression,
  cache: WeakMap<ts.Expression, T>,
  unknown: T,
  read: () => T,
): T {
  if (cache.has(node)) return cache.get(node)!;
  const state = metadataState(node);

  if (state.work >= 4096) return unknown;

  state.work += 1;
  // Cache unknown first so a cyclic constant cannot recurse indefinitely.
  cache.set(node, unknown);
  const result = read();
  cache.set(node, result);

  return result;
}

function stringDescription(
  node: ts.Expression | undefined,
  depth = 0,
): boolean {
  if (!node) return false;
  const state = metadataState(node);

  if (depth > 128) return false;

  return memoMetadata(node, state.descriptions, false, () =>
    readStringDescription(node, depth),
  );
}

function readStringDescription(node: ts.Expression, depth = 0): boolean {
  // Parentheses and type wrappers (`'why' as const`, `satisfies`) keep the
  // value.
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node)
  )
    return stringDescription(node.expression, depth + 1);

  if (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))
    return true;
  const value = localConstant(node);

  return value !== undefined && stringDescription(value, depth + 1);
}

function booleanCondition(node: ts.Expression | undefined, depth = 0): boolean {
  if (!node) return false;
  const state = metadataState(node);

  if (depth > 128) return false;

  return memoMetadata(node, state.conditions, false, () =>
    readBooleanCondition(node, depth),
  );
}

function readBooleanCondition(node: ts.Expression, depth = 0): boolean {
  const value = localConstant(node);

  if (value) return booleanCondition(value, depth + 1);

  if (ts.isConditionalExpression(node))
    return (
      booleanCondition(node.whenTrue, depth + 1) &&
      booleanCondition(node.whenFalse, depth + 1)
    );

  if (
    ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.AmpersandAmpersandToken,
      ts.SyntaxKind.BarBarToken,
      ts.SyntaxKind.QuestionQuestionToken,
    ].includes(node.operatorToken.kind)
  )
    return (
      booleanCondition(node.left, depth + 1) &&
      booleanCondition(node.right, depth + 1)
    );

  return (
    node.kind === ts.SyntaxKind.TrueKeyword ||
    node.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isPrefixUnaryExpression(node) &&
      node.operator === ts.SyntaxKind.ExclamationToken) ||
    (ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.LessThanToken,
        ts.SyntaxKind.LessThanEqualsToken,
        ts.SyntaxKind.GreaterThanToken,
        ts.SyntaxKind.GreaterThanEqualsToken,
        ts.SyntaxKind.InKeyword,
        ts.SyntaxKind.InstanceOfKeyword,
      ].includes(node.operatorToken.kind))
  );
}

export function isPlaywrightTest(expression: ts.Expression): boolean {
  let root = expression;

  while (ts.isPropertyAccessExpression(root)) root = root.expression;

  if (!ts.isIdentifier(root)) return false;

  const declaration = bindingChecker(root.getSourceFile()).getSymbolAtLocation(
    root,
  )?.declarations?.[0];

  if (!declaration) return false;

  const clause = ts.isImportClause(declaration)
    ? declaration
    : playwrightNamedImport(declaration);

  if (!clause || clause.isTypeOnly) return false;

  const module = clause.parent.moduleSpecifier;

  return ts.isStringLiteral(module) && module.text === "@playwright/test";
}

function playwrightNamedImport(declaration: ts.Declaration) {
  if (
    ts.isImportSpecifier(declaration) &&
    !declaration.isTypeOnly &&
    (declaration.propertyName ?? declaration.name).text === "test"
  )
    return declaration.parent.parent;

  return undefined;
}

function unsafeArgument(node: ts.Node, depth = 0): boolean {
  if (
    depth > 128 ||
    ts.isFunctionLike(node) ||
    ts.isClassLike(node) ||
    ts.isSpreadElement(node) ||
    ts.isSpreadAssignment(node)
  )
    return true;

  return (
    ts.forEachChild(node, (child) =>
      unsafeArgument(child, depth + 1) ? true : undefined,
    ) === true
  );
}

// Playwright's fixture predicate, `test.skip(({ browserName }) => …, 'why')`,
// parenthesised or not. A predicate whose parameters or body hold a function,
// a class or a test or suite call is not one: it keeps main's unread entry and stops there, so
// nothing inside it becomes a runnable test.
function fixturePredicate(
  first: ts.Expression | undefined,
  second: ts.Expression | undefined,
): boolean {
  let predicate = first;

  while (predicate && ts.isParenthesizedExpression(predicate))
    predicate = predicate.expression;

  return (
    !!predicate &&
    (ts.isArrowFunction(predicate) || ts.isFunctionExpression(predicate)) &&
    !predicate.parameters.some((parameter) => declaresInside(parameter)) &&
    !declaresInside(predicate.body) &&
    stringDescription(second)
  );
}

// A `.test` read that may be Playwright's `test` under another name, such as
// `pw.test` from `import * as pw`. Only a regex's or object literal's own
// `test` is plainly something else.
function testProperty(node: ts.Identifier): boolean {
  if (!ts.isPropertyAccessExpression(node.parent)) return false;
  let receiver: ts.Expression = node.parent.expression;

  while (ts.isParenthesizedExpression(receiver)) receiver = receiver.expression;

  return (
    node.text === "test" &&
    !ts.isRegularExpressionLiteral(receiver) &&
    !ts.isObjectLiteralExpression(receiver)
  );
}

// A fixture key in the predicate's own parameters, such as `test` in
// `({ test: browser }) => …`, `({ test }) => …`, `({ "test": b }) => …` or
// `({ ["test"]: b }) => …`, names a fixture, not Playwright's `test`.
function fixtureKey(node: ts.Node): boolean {
  // `({ ["test"]: mobile })` holds the key inside a computed name, maybe in
  // parentheses. Only a literal names a fixture there: `[it]` reads `it`.
  let key: ts.Node = node;

  while (ts.isParenthesizedExpression(key.parent)) key = key.parent;

  if (ts.isComputedPropertyName(key.parent)) {
    if (!ts.isStringLiteralLike(node)) return false;
    key = key.parent;
  }

  let pattern: ts.Node = key.parent;

  // `({ ...test })` binds the remaining fixtures, not a fixture named test,
  // and `[test]` in an array pattern is a name, not a key.
  if (
    !ts.isBindingElement(pattern) ||
    !ts.isObjectBindingPattern(pattern.parent) ||
    pattern.dotDotDotToken ||
    (pattern.propertyName ?? pattern.name) !== key
  )
    return false;

  // The key may sit at any depth, `({ items: [{ test: mobile }] })` too.
  while (
    ts.isBindingElement(pattern) ||
    ts.isObjectBindingPattern(pattern) ||
    ts.isArrayBindingPattern(pattern)
  )
    pattern = pattern.parent;

  return ts.isParameter(pattern);
}

// A possible reference to Playwright's `test`: the identifier, a binding to
// its import, a `.test` read, or the string "test" anywhere (`pw['test']`,
// `const { "test": t } = pw`). A property name such as `/x/.test` or the key
// in `{ test: value }` is not one.
function testReference(node: ts.Node): boolean {
  // A shorthand `{ it }` hides its value's symbol, so it counts as a
  // possible reference, as on main.
  if (ts.isShorthandPropertyAssignment(node)) return true;

  if (fixtureKey(node)) return false;

  if (ts.isStringLiteralLike(node)) return node.text === "test";

  if (!ts.isIdentifier(node)) return false;

  if (
    (ts.isPropertyAccessExpression(node.parent) ||
      ts.isPropertyAssignment(node.parent)) &&
    node.parent.name === node
  )
    return testProperty(node);

  return node.text === "test" || isPlaywrightTest(node);
}

// Anything that could declare a test: a function, a class, `new`, a
// possible reference to Playwright's `test`, or any call that is not a plain
// `value.method(...)`, such as `(test)(...)` or `test['describe'](...)`.
function declaresInside(node: ts.Node, depth = 0): boolean {
  if (
    depth > 128 ||
    ts.isFunctionLike(node) ||
    ts.isClassLike(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node) ||
    testReference(node) ||
    (ts.isCallExpression(node) &&
      (!ts.isPropertyAccessExpression(node.expression) ||
        ["test", "suite"].includes(classifyCall(node.expression)?.kind ?? "")))
  )
    return true;

  return (
    ts.forEachChild(node, (child) =>
      declaresInside(child, depth + 1) ? true : undefined,
    ) === true
  );
}

function readableArguments(
  node: ts.CallExpression,
  predicate: boolean,
): boolean {
  return (
    node.arguments.length <= 2 &&
    !node.arguments.some(
      (argument, index) =>
        !(predicate && index === 0) && unsafeArgument(argument),
    ) &&
    isPlaywrightTest(node.expression)
  );
}

// This classification only controls the unread-title entry.
export function isAnnotation(node: ts.CallExpression): boolean {
  const call = classifyCall(node.expression);

  if (call?.kind !== "test" || call.modifiers.length !== 1) return false;

  const modifier = call.modifiers[0]!;

  if (!["slow", "skip", "fixme", "fail"].includes(modifier)) return false;

  const [first, second] = node.arguments;
  const predicate = fixturePredicate(first, second);

  // `test.fail` is an annotation only with a fixture predicate; its other
  // forms keep main's unread entry.
  if (modifier === "fail" && !predicate) return false;

  if (!readableArguments(node, predicate)) return false;

  return modifier === "slow" || !first || predicate || condition(first, second);
}

// `test.skip(condition)` or `test.skip(condition, "why")`, not a title.
function condition(
  first: ts.Expression,
  second: ts.Expression | undefined,
): boolean {
  if (ts.isStringLiteralLike(first) || ts.isTemplateExpression(first))
    return false;

  return (
    (!second && ts.isIdentifier(first)) ||
    booleanCondition(first) ||
    stringDescription(second)
  );
}

// `test.skip()` or `test.fixme()` called inside a body skips the test at
// runtime, conditionally or not, so the test may never prove anything.
export function runtimeSkip(body: ts.Node): string | undefined {
  let reason: string | undefined;

  const visit = (node: ts.Node): void => {
    if (reason) return;

    if (ts.isCallExpression(node)) {
      const parts = dottedName(node.expression);
      const modifier = parts?.length === 2 ? parts[1]! : undefined;

      const declaresTest = node.arguments.some(
        (argument) =>
          ts.isArrowFunction(argument) || ts.isFunctionExpression(argument),
      );

      if (
        parts &&
        TEST_CALLS.has(parts[0]!) &&
        modifier &&
        NOT_RUNNING[modifier] &&
        !declaresTest
      ) {
        reason = `calls ${parts[0]}.${modifier}() in its body`;

        return;
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(body);

  return reason;
}

// A `test` or `it` that a fixtures module exports, taken by import or by a
// destructured require, or Playwright's `test` taken by require. The spec
// calls it as Playwright's test. node:test, vitest and a local object are
// none of these.
function fixturesTest(root: ts.Identifier): boolean {
  const declaration = bindingChecker(root.getSourceFile()).getSymbolAtLocation(
    root,
  )?.declarations?.[0];

  const from = declaration && importedFrom(declaration);

  if (!from || !ts.isStringLiteralLike(from.module)) return false;

  return from.module.text === "@playwright/test"
    ? from.name === "test"
    : from.module.text.startsWith(".") && TEST_CALLS.has(root.text);
}

// The module a binding comes from and the name it has there.
function importedFrom(
  declaration: ts.Declaration,
): { module: ts.Expression; name: string } | undefined {
  if (ts.isImportSpecifier(declaration))
    return declaration.isTypeOnly || declaration.parent.parent.isTypeOnly
      ? undefined
      : {
          module: declaration.parent.parent.parent.moduleSpecifier,
          name: (declaration.propertyName ?? declaration.name).text,
        };

  if (ts.isImportClause(declaration))
    return declaration.isTypeOnly
      ? undefined
      : { module: declaration.parent.moduleSpecifier, name: "default" };

  return ts.isBindingElement(declaration)
    ? requiredFrom(declaration)
    : undefined;
}

// `const { test } = require('…')`.
function requiredFrom(
  declaration: ts.BindingElement,
): { module: ts.Expression; name: string } | undefined {
  const variable = declaration.parent.parent;

  const call = ts.isVariableDeclaration(variable)
    ? variable.initializer
    : undefined;

  const key = declaration.propertyName ?? declaration.name;

  return call &&
    ts.isCallExpression(call) &&
    ts.isIdentifier(call.expression) &&
    call.expression.text === "require" &&
    call.arguments[0] &&
    ts.isIdentifier(key)
    ? { module: call.arguments[0], name: key.text }
    : undefined;
}

// Wrappers that leave the runtime value unchanged.
export function isWrapper(
  node: ts.Node,
): node is
  | ts.ParenthesizedExpression
  | ts.AwaitExpression
  | ts.AsExpression
  | ts.TypeAssertion
  | ts.SatisfiesExpression
  | ts.NonNullExpression {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAwaitExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  );
}

export function unwrap(
  node: ts.Expression | undefined,
): ts.Expression | undefined {
  while (node && isWrapper(node)) node = node.expression;

  return node;
}

// The text of a literal key however it is wrapped: `"page"`, `("page")`,
// `"page" as const` and `"page"!` all name `page`.
export function literalKey(key: ts.Expression): string | undefined {
  const expression = unwrap(key);

  return expression && ts.isStringLiteralLike(expression)
    ? expression.text
    : undefined;
}

// A method call's name and receiver: `a.b()`, `(a.b)()`, `a["b"]()` or
// `a[("b")]()`.
export function methodCall(
  node: ts.CallExpression,
): { name: string; receiver: ts.Expression } | undefined {
  const callee = unwrap(node.expression)!;

  if (ts.isPropertyAccessExpression(callee))
    return { name: callee.name.text, receiver: callee.expression };

  if (!ts.isElementAccessExpression(callee)) return undefined;
  const name = literalKey(callee.argumentExpression);

  return name === undefined ? undefined : { name, receiver: callee.expression };
}

// An inline function, a const bound to one, or a named function declaration.
function isFunction(node: ts.Expression | undefined): boolean {
  while (node && ts.isParenthesizedExpression(node)) node = node.expression;

  if (!node) return false;

  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return true;

  const declaration = ts.isIdentifier(node)
    ? bindingChecker(node.getSourceFile()).getSymbolAtLocation(node)
        ?.valueDeclaration
    : undefined;

  return (
    (declaration !== undefined && ts.isFunctionDeclaration(declaration)) ||
    isFunction(localConstant(node))
  );
}

// A Playwright test object: Playwright's own `test`, a `test` from a
// fixtures module, a const alias of one, or one made from one by `.extend()`.
// A skip marks the suite being loaded, whichever object calls it.
function playwrightTestObject(node: ts.Expression, depth = 0): boolean {
  if (depth > 32) return false;

  if (ts.isParenthesizedExpression(node))
    return playwrightTestObject(node.expression, depth + 1);

  const extended = ts.isCallExpression(node) ? methodCall(node) : undefined;

  if (extended?.name === "extend")
    return playwrightTestObject(extended.receiver, depth + 1);

  if (!ts.isIdentifier(node)) return false;

  if (isPlaywrightTest(node) || fixturesTest(node)) return true;
  const value = localConstant(node);

  return value !== undefined && playwrightTestObject(value, depth + 1);
}

// The argument shapes Playwright reads as a suite skip: `()`, `(condition)`,
// `(condition, description)` and `(callback, description)`. A string title
// and a function body declare one skipped test instead
// (`TestTypeImpl._modifier`). So two arguments skip the suite unless the
// second is a function, or the first is a title and the second may be one.
// Three arguments and a spread keep main's reading.
function skipsItsSuite(call: ts.CallExpression): boolean {
  const [first, second, third] = call.arguments;

  if (third || call.arguments.some(ts.isSpreadElement)) return false;

  if (!first || !second) return true;

  if (isFunction(first) || booleanCondition(first) || stringDescription(second))
    return true;

  return !isFunction(second) && !stringDescription(first);
}

// `test.skip(...)` or `test.fixme(...)` on a Playwright test object, in a
// shape that skips the suite it is called in.
// `test["skip"]()` calls the same method as `test.skip()`.
function suiteSkipCall(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  const method = methodCall(node);

  return (
    method !== undefined &&
    Object.hasOwn(NOT_RUNNING, method.name) &&
    playwrightTestObject(method.receiver) &&
    skipsItsSuite(node)
  );
}

const booleans = new WeakMap<ts.Expression, boolean | undefined>();

// The exact boolean a skip condition evaluates to, when every operand that
// can change it is `true`, `false` or a const bound to one, through `!`,
// `&&`, `||`, `??` and `?:`. Undefined otherwise: in `(flag && false) ?? true`
// the left side may be undefined, so the value is unknown. Each node is read
// once.
function knownBoolean(node: ts.Expression, depth = 0): boolean | undefined {
  if (depth > 128) return undefined;

  if (booleans.has(node)) return booleans.get(node);
  // Unknown first, so a cyclic constant cannot recurse.
  booleans.set(node, undefined);
  const value = readBoolean(node, (child) => knownBoolean(child, depth + 1));
  booleans.set(node, value);

  return value;
}

// Parentheses and type wrappers (`true as const`, `flag!`) keep the value.
function unwrapped(node: ts.Expression): ts.Expression | undefined {
  return ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node)
    ? node.expression
    : undefined;
}

function readBoolean(
  node: ts.Expression,
  next: (child: ts.Expression) => boolean | undefined,
): boolean | undefined {
  const inner = unwrapped(node);

  if (inner) return next(inner);

  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;

  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;

  if (
    ts.isPrefixUnaryExpression(node) &&
    node.operator === ts.SyntaxKind.ExclamationToken
  ) {
    const operand = next(node.operand);

    return operand === undefined ? undefined : !operand;
  }

  if (ts.isConditionalExpression(node)) {
    const condition = next(node.condition);

    if (condition !== undefined)
      return next(condition ? node.whenTrue : node.whenFalse);
    const whenTrue = next(node.whenTrue);

    return whenTrue === next(node.whenFalse) ? whenTrue : undefined;
  }

  if (ts.isBinaryExpression(node))
    return binaryBoolean(node.operatorToken.kind, next(node.left), () =>
      next(node.right),
    );
  const value = ts.isIdentifier(node) ? localConstant(node) : undefined;

  return value && next(value);
}

function binaryBoolean(
  operator: ts.SyntaxKind,
  left: boolean | undefined,
  right: () => boolean | undefined,
): boolean | undefined {
  // An unknown left side can be the result itself, whatever the right is.
  if (left === undefined) return undefined;

  // A boolean is never null or undefined.
  if (operator === ts.SyntaxKind.QuestionQuestionToken) return left;

  if (operator === ts.SyntaxKind.AmpersandAmpersandToken)
    return left ? right() : false;

  if (operator === ts.SyntaxKind.BarBarToken) return left ? true : right();

  return undefined;
}

// A function expression called where it is written, `(() => …)()`: it runs
// in the scope around it, not later as a test, hook or callback does.
function invokedNow(node: ts.Node): boolean {
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node)) return false;
  let callee: ts.Node = node;

  while (ts.isParenthesizedExpression(callee.parent)) callee = callee.parent;

  return (
    ts.isCallExpression(callee.parent) && callee.parent.expression === callee
  );
}

// Runs at once and to its end: no `async` and no generator `*`.
function runsInPlace(node: ts.Node): boolean {
  return (
    invokedNow(node) &&
    !(
      ts.canHaveModifiers(node) &&
      ts
        .getModifiers(node)
        ?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)
    ) &&
    !(ts.isFunctionExpression(node) && node.asteriskToken)
  );
}

const SOME_PATHS = new Set([
  ts.SyntaxKind.IfStatement,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement,
  ts.SyntaxKind.SwitchStatement,
  ts.SyntaxKind.TryStatement,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
]);

// Syntax a call passes through and still runs whenever its scope runs.
function passesThrough(node: ts.Node, from: ts.Node): boolean {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isExpressionStatement(node) ||
    ts.isBlock(node) ||
    ts.isLabeledStatement(node) ||
    ts.isSourceFile(node) ||
    runsInPlace(node) ||
    (ts.isCallExpression(node) &&
      from === node.expression &&
      runsInPlace(skipParentheses(from)))
  );
}

function skipParentheses(node: ts.Node): ts.Node {
  return ts.isParenthesizedExpression(node)
    ? skipParentheses(node.expression)
    : node;
}

// Why capture cannot tell that a skip call runs whenever its scope runs, or
// undefined when it does.
function placementDoubt(call: ts.Node, scope: ts.Node): string | undefined {
  for (let from = call; from !== scope; from = from.parent) {
    const node = from.parent;

    const kind = ts.isBinaryExpression(node)
      ? node.operatorToken.kind
      : node.kind;

    if (SOME_PATHS.has(kind)) return "only on some code paths";

    if (kind === ts.SyntaxKind.CommaToken) return "inside a comma expression";

    if (!passesThrough(node, from))
      return "where BehaviorProof cannot tell whether it runs";
  }

  return undefined;
}

// The skip state a suite or file passes to every test in it, and in its
// nested suites. Capture decides only when it can read a skip as certain;
// otherwise `unknown` says why it cannot tell.
export type ScopeSkip = { skipped?: string; unknown?: string };

type ScopeRead = {
  place: "suite" | "file";
  scope: ts.Node;
  returned: boolean;
  // Labels a `break` or `continue` may have left, with "" for the innermost
  // loop or switch. Code after one runs only on some paths until its target
  // ends.
  breaks: Set<string>;
  // A break left pending outside the called function being read.
  heldByBreak: boolean;
  skipped?: string;
  unknown?: string;
};

function noteSkip(call: ts.CallExpression, read: ScopeRead): void {
  const [condition] = call.arguments;
  const value = condition ? knownBoolean(condition) : true;

  const method = methodCall(call);

  if (value === false || !method) return;
  const owner = unwrap(method.receiver);
  const name = `${owner && ts.isIdentifier(owner) ? owner.text : "test"}.${method.name}()`;

  const doubt = read.returned
    ? "after a possible early return"
    : read.breaks.size || read.heldByBreak
      ? "after a possible break"
      : (placementDoubt(call, read.scope) ??
        (value ? undefined : "under a condition BehaviorProof cannot read"));

  if (!doubt) read.skipped = `in a ${read.place} that calls ${name}`;
  else read.unknown ??= `in a ${read.place} that calls ${name} ${doubt}`;
}

// Reads a scope in the order it runs. A function runs later, as a test, hook
// or callback, unless it is called where it is written; a return inside it
// ends only that function.
function readScope(node: ts.Node, read: ScopeRead): void {
  if (read.skipped || ts.isClassLike(node)) return;

  if (ts.isFunctionLike(node)) {
    if (invokedNow(node)) readCalledFunction(node, read);

    return;
  }

  if (suiteSkipCall(node)) noteSkip(node, read);
  ts.forEachChild(node, (child) => readScope(child, read));

  if (ts.isReturnStatement(node)) read.returned = true;

  if (ts.isBreakOrContinueStatement(node))
    read.breaks.add(node.label?.text ?? "");

  // A jump to this statement ends with it.
  if (ts.isLabeledStatement(node)) read.breaks.delete(node.label.text);

  if (ts.isIterationStatement(node, false) || ts.isSwitchStatement(node))
    read.breaks.delete("");
}

// A called function runs only if the code before it did, so a pending
// return or break around it still holds. A return or break inside it ends
// only that function.
function readCalledFunction(node: ts.Node, read: ScopeRead): void {
  const { returned, breaks, heldByBreak } = read;

  read.heldByBreak = heldByBreak || breaks.size > 0;
  read.breaks = new Set();
  ts.forEachChild(node, (child) => readScope(child, read));
  read.returned = returned;
  read.breaks = breaks;
  read.heldByBreak = heldByBreak;
}

// `test.skip()` or `test.fixme()` called in a describe body, or at the top of
// a file, skips every test there, wherever the call sits among the tests:
// Playwright marks the suite being loaded. Only a call that capture can
// evaluate fully as true skips; `false` does nothing; anything else leaves
// the skip state unknown.
export function scopeSkip(body: ts.Node, place: "suite" | "file"): ScopeSkip {
  const read: ScopeRead = {
    place,
    scope: body,
    returned: false,
    breaks: new Set(),
    heldByBreak: false,
  };

  readScope(body, read);

  if (read.skipped) return { skipped: read.skipped };

  return read.unknown ? { unknown: read.unknown } : {};
}

// The skip state a suite's tests take: a skipped suite, a skip its parent
// passes down, or one in its own body. A skip capture can decide wins over
// one it cannot.
export function suiteSkip(
  modifiers: string[],
  body: ts.Node,
  outer: ScopeSkip,
): ScopeSkip {
  if (notRunningModifier(modifiers))
    return { skipped: "inside a skipped suite" };

  if (outer.skipped) return outer;
  const own = scopeSkip(body, "suite");

  return own.skipped || !outer.unknown ? own : outer;
}
