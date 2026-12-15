import ts from "typescript";
import {
  bindingChecker,
  isWrapper,
  literalKey,
  methodCall,
  unwrap,
} from "./extract-declarations.js";

interface AssertionReads {
  [name: string]: string;
}

export const READS: AssertionReads = {
  count: "toHaveCount",
  innerText: "toHaveText",
  textContent: "toHaveText",
  inputValue: "toHaveValue",
  getAttribute: "toHaveAttribute",
  isVisible: "toBeVisible",
  isHidden: "toBeHidden",
  isEnabled: "toBeEnabled",
  isDisabled: "toBeDisabled",
  isChecked: "toBeChecked",
  isEditable: "toBeEditable",
};

// Capture reads a test from `test(...)` or `it(...)`, so both count, as does
// the same test selected or marked with `.only`, `.skip`, `.fixme`, `.fail`
// or `.slow`.
const TEST_NAMES = new Set(["test", "it"]);

function isTestCallee(callee: ts.Expression): boolean {
  if (ts.isIdentifier(callee)) return TEST_NAMES.has(callee.text);

  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    TEST_NAMES.has(callee.expression.text) &&
    ["only", "skip", "fixme", "fail", "slow"].includes(callee.name.text)
  );
}

export function isPage(
  scope: ts.SignatureDeclaration,
  parameter: ts.ParameterDeclaration,
  name: string,
): boolean {
  return (
    ts.isCallExpression(scope.parent) &&
    isTestCallee(scope.parent.expression) &&
    // Only the first argument carries fixtures; the second is testInfo.
    scope.parameters[0] === parameter &&
    ts.isObjectBindingPattern(parameter.name) &&
    parameter.name.elements.some(
      (element) =>
        !element.dotDotDotToken &&
        ts.isIdentifier(element.name) &&
        element.name.text === name &&
        (element.propertyName
          ? keyName(element.propertyName)
          : element.name.text) === "page",
    )
  );
}

// The fixture a destructuring key names: `page`, `"page"` and `["page"]`
// all name the same one; any other computed key names none we can read.
function keyName(key: ts.PropertyName): string | undefined {
  if (ts.isComputedPropertyName(key)) return literalKey(key.expression);

  return ts.isIdentifier(key) || ts.isStringLiteralLike(key)
    ? key.text
    : undefined;
}

export function readValue(actual: ts.Expression): ts.Expression {
  return ts.isBinaryExpression(actual) &&
    [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(
      actual.operatorToken.kind,
    ) &&
    (ts.isStringLiteral(actual.right) ||
      ts.isNumericLiteral(actual.right) ||
      actual.right.kind === ts.SyntaxKind.NullKeyword)
    ? actual.left
    : actual;
}

export function isNewPage(initial: ts.Expression): boolean {
  return (
    ts.isAwaitExpression(initial) &&
    ts.isCallExpression(initial.expression) &&
    ts.isPropertyAccessExpression(initial.expression.expression) &&
    initial.expression.expression.name.text === "newPage"
  );
}

const LOCATOR_CHAIN = new Set([
  "locator",
  "frameLocator",
  "and",
  "or",
  "filter",
  "first",
  "last",
  "nth",
]);

// A locator chain that reaches a page through at least one semantic locator,
// following const aliases and chain methods such as `.first()`. A read such
// as `.count()` is allowed only outermost, even through a const alias.
export function isScopedLocator(
  target: ts.Expression | undefined,
  semantic: (name: string) => boolean,
  resolve: (
    node: ts.Expression,
    mode: "page" | "value",
  ) => ts.Expression | undefined,
): boolean {
  const seen = new Set<ts.Expression>();
  let located = false;
  let node = target;
  let outer = unwrap(target);

  while (node && !seen.has(node)) {
    seen.add(node);

    if (located && resolve(node, "page")) return true;
    const call = ts.isCallExpression(node) ? methodCall(node) : undefined;

    if (isWrapper(node)) node = node.expression;
    else if (ts.isIdentifier(node)) {
      const value = resolve(node, "value");

      if (node === outer) outer = unwrap(value);
      node = value;
    } else if (call) {
      if (semantic(call.name)) located = true;
      else if (
        !LOCATOR_CHAIN.has(call.name) &&
        !(node === outer && Object.hasOwn(READS, call.name))
      )
        return false;
      node = call.receiver;
    } else return false;
  }

  return false;
}

// Playwright and Testing Library queries; `store.getById` is not one.
const GET_BY =
  /^getBy(?:Role|Text|Label|LabelText|Placeholder|PlaceholderText|AltText|Title|TestId|DisplayValue)$/;

// Playwright reads that only a page answers.
const PAGE_READS = new Set(["url", "title", "locator"]);

// A Playwright read on a property named `page`, whatever the object:
// `basketPage.page.url()` or `this.page.locator("#total")`.
function readsPageProperty(call: ts.CallExpression): boolean {
  const method = methodCall(call);

  if (!method || !PAGE_READS.has(method.name)) return false;
  const receiver = unwrap(method.receiver);

  if (receiver && ts.isPropertyAccessExpression(receiver))
    return receiver.name.text === "page";

  return (
    !!receiver &&
    ts.isElementAccessExpression(receiver) &&
    literalKey(receiver.argumentExpression) === "page"
  );
}

// The receiver, not any word in the target: the chain's root is the
// identifier `page`, `screen` or `locator`, a call along the chain is a
// Playwright or Testing Library `getBy…` query, or a Playwright read on a
// `page` property. A word inside a string, or a property such as
// `cache.page` used as a plain value, is not a receiver. Type assertions keep
// the receiver.
export function namesProductSurface(
  target: ts.Expression | undefined,
): boolean {
  let node = target;

  while (node) {
    if (ts.isCallExpression(node)) {
      if (GET_BY.test(calleeName(node.expression)) || readsPageProperty(node))
        return true;
      node = node.expression;
    } else if (
      isWrapper(node) ||
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    )
      node = node.expression;
    else
      return (
        ts.isIdentifier(node) && /^(?:page|screen|locator)$/.test(node.text)
      );
  }

  return false;
}

function calleeName(callee: ts.Expression): string {
  while (isWrapper(callee)) callee = callee.expression;

  if (ts.isIdentifier(callee)) return callee.text;

  if (ts.isElementAccessExpression(callee))
    return literalKey(callee.argumentExpression) ?? "";

  return ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
}

// What a block-bodied callback returns. A bare `return;` or a path that can
// reach the end returns `undefined`, which reads nothing, so the block
// counts only when every return has a value and its last statement returns.
function returnedValues(body: ts.Block): ts.Expression[] {
  const values: ts.Expression[] = [];
  let bare = false;

  const visit = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;

    if (ts.isReturnStatement(node)) {
      if (node.expression) values.push(node.expression);
      else bare = true;
    }

    ts.forEachChild(node, visit);
  };

  ts.forEachChild(body, visit);

  const last = body.statements.at(-1);

  return bare || !last || !ts.isReturnStatement(last) ? [] : values;
}

// What an assertion reads. `expect.poll(fn)` reads the values `fn` returns;
// any other function passed to `expect` is itself the value under test, so
// it names no product surface.
export function assertionTargets(
  target: ts.Expression | undefined,
  polled: boolean,
): ts.Expression[] {
  let callback = target;

  while (callback && isWrapper(callback)) callback = callback.expression;

  // A generator returns an iterator at once, so it reads nothing.
  const inline =
    callback &&
    (ts.isArrowFunction(callback) ||
      (ts.isFunctionExpression(callback) && !callback.asteriskToken))
      ? callback
      : undefined;

  // A polled reference such as `expect.poll(screen.readCache)` says nothing
  // about what it returns.
  if (polled && !inline) return [];

  if (!inline) return target ? [target] : [];

  if (!polled) return [];

  return ts.isBlock(inline.body) ? returnedValues(inline.body) : [inline.body];
}

type Locate = (
  node: ts.Expression,
  mode: "page" | "value",
) => ts.Expression | undefined;

/** True when an assertion on `target` reads a product surface. */
export function productTarget(
  target: ts.Expression | undefined,
  polled: boolean,
  semantic: (name: string) => boolean,
  locate: Locate,
): boolean {
  // A scoped locator must reach the test's page fixture. A const page, even
  // from `newPage()`, could be any object, so it gets no credit, as on main.
  const page: Locate = (node, mode) =>
    mode === "page" && ts.isIdentifier(node) && locate(node, "value")
      ? undefined
      : locate(node, mode);

  // Every value a poll may return must read the product; one internal
  // return can pass the assertion on its own.
  const values = assertionTargets(target, polled);

  return (
    values.length > 0 &&
    values.every(
      (value) =>
        namesProductSurface(value) || isScopedLocator(value, semantic, page),
    )
  );
}

// The one declaration an identifier refers to, or undefined when it has
// none here or several (a var declared twice, a merged enum).
export function soleDeclaration(
  node: ts.Identifier,
): ts.Declaration | undefined {
  const declarations =
    bindingChecker(node.getSourceFile()).getSymbolAtLocation(node)
      ?.declarations ?? [];

  return declarations.length === 1 ? declarations[0] : undefined;
}

// The parameter a declaration belongs to: the parameter itself, or a name
// destructured from it, such as `p` in `({ page: p })`.
export function parameterOf(
  declaration: ts.Node,
): ts.ParameterDeclaration | undefined {
  let node = declaration;

  while (
    ts.isBindingElement(node) ||
    ts.isObjectBindingPattern(node) ||
    ts.isArrayBindingPattern(node)
  )
    node = node.parent;

  return ts.isParameter(node) ? node : undefined;
}
