import { setupWaitTracker } from "./extract-waits.js";
import {
  TEST_CALLS,
  classifyCall,
  dottedName,
  notRunningModifier,
  isAnnotation,
  isPlaywrightTest,
  runtimeSkip,
  scopeSkip,
  suiteSkip,
  type ScopeSkip,
} from "./extract-declarations.js";

export { classifyCall } from "./extract-declarations.js";

import {
  READS,
  isPage,
  readValue,
  isNewPage,
  productTarget,
  soleDeclaration,
  parameterOf,
} from "./extract-assert-reads.js";
import { ScriptDepthError, stepHelperName } from "./script-functions.js";
import { createHash } from "node:crypto";

import ts from "typescript";

import {
  firstSyntaxError,
  expressionDeclarations,
  type ResolvedModule,
  resolveRelative,
  sourceModuleSpecifiers,
  runtimeModuleSpecifiers,
  functionBody,
  declarationCount,
  moduleSpecifiers as readModuleSpecifiers,
  isNodeAssertCall,
  nodeAssertBindings,
  parse,
  sourceBlock,
  stableTestId,
} from "./extract-source.js";

export { stableTestId, parses } from "./extract-source.js";

import { gradeBody } from "./extract-grade.js";

export { titleDeduction } from "./extract-grade.js";

import type { TestFact, UnparsedTest } from "./types.js";

const INTERACTIONS = new Set([
  "check",
  "click",
  "dblclick",
  "dragTo",
  "fill",
  "goto",
  "hover",
  "press",
  "selectOption",
  "setInputFiles",
  "swipe",
  "tap",
  "type",
  "uncheck",
]);

const SEMANTIC_LOCATORS = new Set([
  "getByAltText",
  "getByLabel",
  "getByPlaceholder",
  "getByRole",
  "getByText",
  "getByTitle",
]);

const OBSERVABLE_MATCHERS = new Set([
  "toBeAttached",
  "toBeChecked",
  "toBeDisabled",
  "toBeEditable",
  "toBeEmpty",
  "toBeEnabled",
  "toBeFocused",
  "toBeHidden",
  "toBeInViewport",
  "toBeVisible",
  "toContainText",
  "toHaveAttribute",
  "toHaveCount",
  "toHaveText",
  "toHaveTitle",
  "toHaveURL",
  "toHaveValue",
  "toHaveValues",
  "toPass",
]);

function calledName(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) return expression.text;

  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;

  return undefined;
}

// Loop variables of the parametrised test currently being read, so
// `page.goto(path)` inside `for (const path of [...])` reads as the value.
let bindings = new Map<string, string>();

function literalText(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;

  if (ts.isIdentifier(node)) return bindings.get(node.text);

  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;

    for (const span of node.templateSpans) {
      const value = literalText(span.expression);

      if (value === undefined) return undefined;
      text += value + span.literal.text;
    }

    return text;
  }

  return undefined;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

const EXPECT_ROOTS = new Set(["expect", "expect.soft", "expect.poll"]);

function expectRoot(
  matcherCall: ts.CallExpression,
): ts.CallExpression | undefined {
  if (!ts.isPropertyAccessExpression(matcherCall.expression)) return undefined;
  let target: ts.Expression = matcherCall.expression.expression;

  while (ts.isPropertyAccessExpression(target)) target = target.expression;

  if (!ts.isCallExpression(target)) return undefined;
  const callee = target.expression;

  const root = ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression)
      ? `${callee.expression.text}.${callee.name.text}`
      : undefined;

  return root && EXPECT_ROOTS.has(root) ? target : undefined;
}

type Target = { text: string; semantic: boolean };

interface LocatorNouns {
  getByRole: (name?: string) => string;
  getByLabel: (name?: string) => string;
  getByPlaceholder: (name?: string) => string;
  getByText: (name?: string) => string;
  getByTitle: (name?: string) => string;
  getByAltText: (name?: string) => string;
  getByTestId: (name?: string) => string;
  [name: string]: (name?: string) => string;
}

const LOCATOR_NOUNS: LocatorNouns = {
  getByRole: (name) => name ?? "element",
  getByLabel: () => "field",
  getByPlaceholder: () => "field",
  getByText: () => "text",
  getByTitle: () => "element",
  getByAltText: () => "image",
  getByTestId: () => "element",
};

// Describes what a locator chain points at, in words a product owner would
// use ("the \"Join\" button") rather than the selector that finds it.
function describeTarget(expression: ts.Expression): Target {
  let node: ts.Expression | undefined = expression;

  while (node) {
    if (ts.isCallExpression(node)) {
      const name = calledName(node.expression);

      if (name && name in LOCATOR_NOUNS) {
        const first = literalText(node.arguments[0]);
        const options = node.arguments[1];
        let accessible: string | undefined;
        let pattern: string | undefined;

        if (options && ts.isObjectLiteralExpression(options)) {
          for (const property of options.properties) {
            if (
              ts.isPropertyAssignment(property) &&
              ts.isIdentifier(property.name) &&
              property.name.text === "name"
            ) {
              accessible = literalText(property.initializer);

              if (ts.isRegularExpressionLiteral(property.initializer))
                pattern = property.initializer.text;
            }
          }
        }

        if (name === "getByRole") {
          const role = first ?? "element";

          return {
            text: accessible
              ? `the "${accessible}" ${role}`
              : pattern
                ? `the ${role} matching ${pattern}`
                : `the ${role}`,
            semantic: true,
          };
        }

        const noun = LOCATOR_NOUNS[name]!(first);

        if (name === "getByText")
          return {
            text: first ? `the "${first}" text` : "the text",
            semantic: true,
          };

        return {
          text: first ? `the "${first}" ${noun}` : `the ${noun}`,
          semantic: name !== "getByTestId",
        };
      }

      if (name === "locator" || name === "$" || name === "$$") {
        const selector = literalText(node.arguments[0]);

        return {
          text: selector ? `the element at \`${selector}\`` : "an element",
          semantic: false,
        };
      }

      node = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.expression
        : undefined;
      continue;
    }

    if (ts.isPropertyAccessExpression(node)) {
      node = node.expression;
      continue;
    }

    if (ts.isIdentifier(node)) {
      if (node.text === "page") return { text: "the page", semantic: true };

      return { text: `\`${node.text}\``, semantic: false };
    }

    break;
  }

  return { text: "an element", semantic: false };
}

// Name only what capture can read, never the URL the expression would return.
function computedSource(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;

  if (ts.isIdentifier(node)) return `\`${node.text}\``;
  let source: string | undefined;

  const visit = (child: ts.Node): void => {
    if (ts.isStringLiteral(child) || ts.isNoSubstitutionTemplateLiteral(child))
      source = `"${child.text}"`;
    ts.forEachChild(child, visit);
  };

  visit(node);

  return source;
}

// One English phrase per user action the test performs, in source order.
function stepPhrase(
  name: string,
  call: ts.CallExpression,
): { phrase: string; semantic: boolean } | undefined {
  const receiver = ts.isPropertyAccessExpression(call.expression)
    ? call.expression.expression
    : undefined;

  const target = receiver
    ? describeTarget(receiver)
    : { text: "an element", semantic: false };

  const first = literalText(call.arguments[0]);

  switch (name) {
    case "goto": {
      if (first) return { phrase: `opens "${first}"`, semantic: true };

      const source =
        first === undefined ? computedSource(call.arguments[0]) : undefined;

      return {
        phrase: source
          ? `opens a page computed from ${source}`
          : "opens a page",
        semantic: false,
      };
    }

    case "click":
      return { phrase: `clicks ${target.text}`, semantic: target.semantic };
    case "dblclick":
      return {
        phrase: `double-clicks ${target.text}`,
        semantic: target.semantic,
      };
    case "fill":
      return { phrase: `fills ${target.text}`, semantic: target.semantic };
    case "type":
      return { phrase: `types into ${target.text}`, semantic: target.semantic };
    case "press":
      return first
        ? { phrase: `presses ${first}`, semantic: true }
        : { phrase: "presses a key", semantic: false };
    case "check":
      return { phrase: `checks ${target.text}`, semantic: target.semantic };
    case "uncheck":
      return { phrase: `unchecks ${target.text}`, semantic: target.semantic };
    case "selectOption":
      return {
        phrase: `selects an option in ${target.text}`,
        semantic: target.semantic,
      };
    case "hover":
      return {
        phrase: `hovers over ${target.text}`,
        semantic: target.semantic,
      };
    case "dragTo":
      return { phrase: `drags ${target.text}`, semantic: target.semantic };
    case "setInputFiles":
      return {
        phrase: `attaches a file to ${target.text}`,
        semantic: target.semantic,
      };
    case "tap":
      return { phrase: `taps ${target.text}`, semantic: target.semantic };
    case "swipe":
      return { phrase: `swipes ${target.text}`, semantic: target.semantic };
    default:
      return undefined;
  }
}

// One English phrase per observable outcome the test asserts.
function expectationPhrase(
  matcher: string,
  negated: boolean,
  target: Target,
  expected: ts.Expression | undefined,
  mixed = false,
): string | undefined {
  const not = negated ? "not " : "";
  const argument = literalText(expected);

  switch (matcher) {
    case "toBeVisible":
      return `${target.text} is ${not}visible`;
    case "toBeHidden":
      return negated
        ? `${target.text} stays visible`
        : `${target.text} is hidden`;
    case "toBeAttached":
      return `${target.text} is ${not}present`;
    case "toBeInViewport":
      return `${target.text} is ${not}on screen`;
    case "toHaveText":
    case "toContainText":
      return argument
        ? `${target.text} ${not}shows "${argument}"`
        : `${target.text} ${not}shows the expected text`;
    case "toHaveURL":
      return argument
        ? `the page URL ${negated ? "does not become" : "becomes"} "${argument}"`
        : `the page URL ${negated ? "does not change" : "changes"} as expected`;
    case "toHaveTitle":
      return argument
        ? `the page title ${negated ? "does not become" : "becomes"} "${argument}"`
        : "the page title changes as expected";
    case "toBeEnabled":
      return `${target.text} is ${not}enabled`;
    case "toBeDisabled":
      return `${target.text} is ${not}disabled`;
    case "toBeChecked":
      return mixed
        ? `${target.text} is ${not}partly checked`
        : `${target.text} is ${not}checked`;
    case "toBeFocused":
      return `${target.text} is ${not}focused`;
    case "toBeEmpty":
      return `${target.text} is ${not}empty`;
    case "toBeEditable":
      return `${target.text} is ${not}editable`;
    case "toHaveValue":
      return argument
        ? `${target.text} ${not}holds "${argument}"`
        : `${target.text} ${not}holds the expected value`;
    case "toHaveCount": {
      const count = expected?.getText();

      return count
        ? `${target.text} ${not}has ${count} item${count === "1" ? "" : "s"}`
        : `${target.text} ${not}has the expected number of items`;
    }

    case "toHaveAttribute":
      return `${target.text} ${not}carries the expected attribute`;
    default:
      return undefined;
  }
}

function expectedTarget(expectCall: ts.CallExpression): Target {
  const subject = expectCall.arguments[0];

  return subject
    ? describeTarget(subject)
    : { text: "the page", semantic: false };
}

function negatedMatcher(matcherCall: ts.CallExpression): boolean {
  let node: ts.Expression = matcherCall.expression;

  while (ts.isPropertyAccessExpression(node)) {
    if (node.name.text === "not") return true;
    node = node.expression;
  }

  return false;
}

// Each state matcher's own boolean option: toBeVisible({ visible: false })
// asserts the opposite, exactly as .not does.
const STATE_OPTIONS = new Map([
  ["toBeAttached", "attached"],
  ["toBeChecked", "checked"],
  ["toBeEditable", "editable"],
  ["toBeEnabled", "enabled"],
  ["toBeVisible", "visible"],
]);

// Undefined when the option is not a literal boolean, so the outcome cannot
// be phrased either way.
function stateOption(
  options: ts.Expression | undefined,
  option: string,
  absent = true,
): boolean | undefined {
  if (!options) return absent;
  const literal = optionsLiteral(options);

  if (!literal) return undefined;
  let state: boolean | undefined = absent;

  for (const property of literal.properties) {
    const name =
      property.name &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
        ? property.name.text
        : undefined;

    if (name === undefined) state = undefined;
    else if (name === option) state = booleanLiteral(property);
  }

  return state;
}

function unwrapped(expression: ts.Expression): ts.Expression {
  while (
    ts.isAsExpression(expression) ||
    ts.isParenthesizedExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  )
    expression = expression.expression;

  return expression;
}

// An options variable reads as the object literal of a top-level const in
// the same file, as loop arrays do. A let can change before the call,
// and capture never follows an import, so those stay unread. So does a name
// the file declares more than once, because a closer one may hide the const.
// A const still lets the file change the object, so the name must appear
// only as the options of expect matchers, which only read it. An exported
// const lets an importing file change it, so that stays unread too.
function optionsLiteral(
  options: ts.Expression,
): ts.ObjectLiteralExpression | undefined {
  const target = unwrapped(options);

  if (ts.isObjectLiteralExpression(target)) return target;

  if (!ts.isIdentifier(target)) return undefined;
  const sourceFile = target.getSourceFile();

  if (declarationCount(sourceFile, target.text) !== 1) return undefined;

  for (const statement of sourceFile.statements)
    if (
      ts.isVariableStatement(statement) &&
      statement.declarationList.flags & ts.NodeFlags.Const &&
      !statement.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
    )
      for (const declaration of statement.declarationList.declarations)
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === target.text &&
          declaration.initializer
        ) {
          const initializer = unwrapped(declaration.initializer);

          return ts.isObjectLiteralExpression(initializer) &&
            onlyMatcherOptions(sourceFile, declaration.name)
            ? initializer
            : undefined;
        }

  return undefined;
}

// True when every use of the name, other than its declaration, is a whole
// argument of an expect matcher call. Any other use, such as an assignment
// to a property, a delete or a call that receives the object, may change it.
function onlyMatcherOptions(
  sourceFile: ts.SourceFile,
  declared: ts.Identifier,
): boolean {
  let only = true;

  const visit = (node: ts.Node): void => {
    if (
      only &&
      ts.isIdentifier(node) &&
      node !== declared &&
      node.text === declared.text &&
      !propertyName(node)
    ) {
      let argument: ts.Node = node;

      while (
        ts.isAsExpression(argument.parent) ||
        ts.isParenthesizedExpression(argument.parent) ||
        ts.isSatisfiesExpression(argument.parent)
      )
        argument = argument.parent;
      const call = argument.parent;
      only =
        ts.isCallExpression(call) &&
        call.arguments.some((each) => each === argument) &&
        expectRoot(call) !== undefined;
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return only;
}

// A name after a dot or before a colon is a property, not the variable.
function propertyName(node: ts.Identifier): boolean {
  const parent = node.parent;

  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertyDeclaration(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node)
  );
}

function booleanLiteral(
  property: ts.ObjectLiteralElementLike,
): boolean | undefined {
  if (!ts.isPropertyAssignment(property)) return undefined;

  if (property.initializer.kind === ts.SyntaxKind.TrueKeyword) return true;

  if (property.initializer.kind === ts.SyntaxKind.FalseKeyword) return false;

  return undefined;
}

// Resolve subjects and their nearest const bindings without changing their wording.
function locatorSubject(
  expression: ts.Expression,
  seen = new Set<ts.Expression>(),
  mode: "locator" | "value" | "page" = "locator",
): ts.Expression | undefined {
  if (seen.has(expression)) return undefined;
  seen.add(expression);
  let node: ts.Expression | undefined = expression;

  if (mode !== "locator" && !ts.isIdentifier(node)) return undefined;

  while (node) {
    node = unwrapped(node);

    if (ts.isAwaitExpression(node)) {
      node = node.expression;
    } else if (ts.isCallExpression(node)) {
      const name = calledName(node.expression);

      if (
        name &&
        (Object.hasOwn(LOCATOR_NOUNS, name) ||
          ["locator", "$", "$$"].includes(name))
      )
        return expression;
      node = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.expression
        : undefined;
    } else if (ts.isPropertyAccessExpression(node)) {
      node = node.expression;
    } else if (ts.isIdentifier(node)) {
      // TypeScript's own binder finds the declaration, so any shadowing
      // (a var, an enum, a function's own name, a catch or loop binding)
      // is seen as it is.
      const declaration = soleDeclaration(node);

      if (!declaration) return undefined;
      const parameter = parameterOf(declaration);

      if (parameter)
        return mode === "page" && isPage(parameter.parent, parameter, node.text)
          ? expression
          : undefined;

      if (
        !ts.isVariableDeclaration(declaration) ||
        !ts.isVariableDeclarationList(declaration.parent) ||
        !ts.isIdentifier(declaration.name) ||
        // "await using" sets the Const bit too, so compare the whole kind.
        (declaration.parent.flags & ts.NodeFlags.BlockScoped) !==
          ts.NodeFlags.Const ||
        !declaration.initializer
      )
        return undefined;
      const initial = unwrapped(declaration.initializer);

      if (mode === "value") return initial;

      if (mode === "page") return isNewPage(initial) ? expression : undefined;

      return locatorSubject(initial, seen) ? expression : undefined;
    } else return undefined;
  }

  return undefined;
}

const ASSERT_METHODS = new Map([
  ["ok", false],
  ["equal", false],
  ["strictEqual", false],
  ["deepEqual", false],
  ["deepStrictEqual", false],
  ["match", false],
  ["notEqual", true],
  ["notStrictEqual", true],
  ["notDeepEqual", true],
  ["notDeepStrictEqual", true],
  ["doesNotMatch", true],
]);

// Read node:assert checks only on page and locator values.
const productAssertionTarget = (
  target: ts.Expression | undefined,
  polled = false,
) =>
  productTarget(
    target,
    polled,
    (name) => Object.hasOwn(LOCATOR_NOUNS, name),
    (receiver, mode) => locatorSubject(receiver, undefined, mode),
  );

function nodeAssertion(
  call: ts.CallExpression,
  parts: string[],
): { matcher: string; phrase: string | undefined } | undefined {
  let method = parts.length === 3 ? parts[2]! : parts.at(-1)!;

  if (parts.length === 2 && method === "strict") method = "ok";

  if (
    parts.length === 1 &&
    !ASSERT_METHODS.has(method) &&
    call.arguments.length === 1
  )
    method = "ok";
  let negated = ASSERT_METHODS.get(method);

  if (negated === undefined || !call.arguments[0]) return undefined;
  let actual = unwrapped(call.arguments[0]);

  if (ts.isIdentifier(actual)) {
    const initial = locatorSubject(actual, new Set(), "value");

    if (!initial || !ts.isAwaitExpression(initial)) return undefined;

    actual = initial;
  }

  actual = unwrapped(readValue(actual));

  const awaited = ts.isAwaitExpression(actual) ? actual : undefined;
  const read = unwrapped(awaited?.expression ?? actual);

  if (
    !ts.isCallExpression(read) ||
    !ts.isPropertyAccessExpression(read.expression)
  )
    return undefined;
  const name = calledName(read.expression)!;

  const receiver = read.expression.expression;
  const page = locatorSubject(receiver, new Set(), "page");

  const matcher =
    page && ((name === "title" && awaited) || (name === "url" && !awaited))
      ? name === "title"
        ? "toHaveTitle"
        : "toHaveURL"
      : awaited && locatorSubject(receiver) && Object.hasOwn(READS, name)
        ? READS[name]
        : undefined;

  if (!matcher) return undefined;
  const expected = method === "ok" ? undefined : call.arguments[1];

  if (name.startsWith("is")) {
    if (expected?.kind === ts.SyntaxKind.FalseKeyword) negated = !negated;
    else if (method !== "ok" && expected?.kind !== ts.SyntaxKind.TrueKeyword)
      return { matcher, phrase: undefined };
  } else if (method === "ok") return undefined;

  return {
    matcher,
    phrase: expectationPhrase(
      matcher,
      negated,
      describeTarget(receiver),
      expected,
    ),
  };
}

function isTestStep(node: ts.CallExpression): boolean {
  return (
    calledName(node.expression) === "step" &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "test"
  );
}

function scriptHelper(
  node: ts.CallExpression,
  context: {
    helpers: HelperIndex;
    namedCheck: boolean;
    depth: number;
    script: ScriptBodyOptions | undefined;
  },
) {
  const helper = helperCall(node, context.helpers);

  return context.namedCheck ||
    (context.script &&
      (context.depth >= HELPER_DEPTH ||
        (helper && context.script.localFile(helper))))
    ? undefined
    : helper;
}

function inspectNodeAssertion(
  call: ts.CallExpression,
  parts: string[],
  direct: boolean,
  script?: ScriptBodyOptions,
) {
  if (!direct) return undefined;
  const data = script?.dataAssertion(call, parts);

  if (script && !data) return undefined;
  const locator = nodeAssertion(call, parts);

  return locator ? { ...locator, human: true } : data;
}

function followScriptFunction(
  node: ts.Node,
  script: ScriptBodyOptions | undefined,
  context: {
    visit: (node: ts.Node) => void;
    reached: Set<ts.Node>;
    activeHelpers: Set<ts.Node>;
    helperNames: string[];
  },
) {
  if (
    node.parent &&
    ts.isCallExpression(node.parent) &&
    node.parent.expression === node &&
    script?.namedCheck(node.parent)
  )
    return;

  for (const local of script?.localFunctions(node) ?? []) {
    if (context.reached.has(local.body)) continue;

    if (context.helperNames.length >= 64) throw new ScriptDepthError();
    context.reached.add(local.body);
    context.activeHelpers.add(local.body);
    context.helperNames.push(local.name);
    context.visit(local.body);
    context.helperNames.pop();
    context.activeHelpers.delete(local.body);
  }
}

function bodyStepTitle(
  node: ts.CallExpression,
  check: ReturnType<ScriptBodyOptions["namedCheck"]>,
) {
  return check?.kind === "step"
    ? check.phrase
    : isTestStep(node)
      ? literalText(node.arguments[0])
      : undefined;
}

function trackPreconditions(
  body: ts.Node,
  script: ScriptBodyOptions | undefined,
  preconditions: string[],
) {
  const recordOutcome = (
    node: ts.Node,
    phrase: string,
    precondition = false,
  ) => {
    script?.onEvidence?.(node);

    if (
      script &&
      (precondition || node.getSourceFile() !== body.getSourceFile())
    )
      preconditions.push(phrase);
  };

  return recordOutcome;
}

function inspectBody(
  body: ts.Node,
  title: string,
  helpers: HelperIndex = new Map(),
  nodeAssertNames: ReadonlySet<string> = new Set(),
  isBrowserBinding?: (node: ts.Identifier) => boolean,
  script?: ScriptBodyOptions,
) {
  const interactions: string[] = [];
  const assertions: string[] = [];
  const semanticLocators: string[] = [];
  const setup: string[] = [];

  // `title` marks a test.step title. `restated` marks a title that an action
  // inside its own step says again, so it is not a written step of its own.
  const steps: {
    phrase: string;
    semantic: boolean;
    helper?: string;
    title?: true;
    restated?: true;
  }[] = [];

  const expectations: string[] = [];
  const preferredOutcomes: string[] = [];
  const preconditions: string[] = [];

  const recordOutcome = trackPreconditions(body, script, preconditions);

  const unphrasedOutcomes: string[] = [];
  // Phrased and unphrased outcomes in the order the test asserts them.
  const outcomes: string[] = [];
  let describedAssertions = 0;

  const waits = setupWaitTracker(assertions, outcomes, expectations, {
    unphrasedOutcomes,
    script: Boolean(script),
  });

  let structuralSelector = false;
  let implementationAssertion = false;
  let arbitraryWait = false;
  let nodeAssertCall = false;
  let drivesBrowser = false;
  const activeHelpers = new Set<ts.Node>();
  let conditionalDepth = 0;
  const helperNames: string[] = [];
  const reached = new Set<ts.Node>();

  const inBranch = (
    node: ts.Node,
    helperBodies: ReadonlySet<ts.Node>,
  ): boolean => {
    let child = node;
    let branched = false;

    // Stop at the helper's body, including expression bodies of arrow helpers.
    // Conditions in the test itself keep their existing wording.
    while (child.parent && !helperBodies.has(child)) {
      const parent = child.parent;

      if (
        (ts.isIfStatement(parent) &&
          (child === parent.thenStatement || child === parent.elseStatement)) ||
        (ts.isConditionalExpression(parent) &&
          (child === parent.whenTrue || child === parent.whenFalse)) ||
        (ts.isBinaryExpression(parent) &&
          child === parent.right &&
          [
            ts.SyntaxKind.AmpersandAmpersandToken,
            ts.SyntaxKind.BarBarToken,
            ts.SyntaxKind.QuestionQuestionToken,
            ts.SyntaxKind.AmpersandAmpersandEqualsToken,
            ts.SyntaxKind.BarBarEqualsToken,
            ts.SyntaxKind.QuestionQuestionEqualsToken,
          ].includes(parent.operatorToken.kind)) ||
        (ts.isCaseClause(parent) && child !== parent.expression) ||
        ts.isDefaultClause(parent) ||
        ts.isCatchClause(parent)
      )
        branched = true;
      child = parent;
    }

    return helperBodies.has(child) && branched;
  };

  const mayPhrase = (phrase: string): string => {
    interface InteractionVerbs {
      opens: string;
      clicks: string;
      "double-clicks": string;
      fills: string;
      types: string;
      presses: string;
      checks: string;
      unchecks: string;
      selects: string;
      hovers: string;
      drags: string;
      attaches: string;
      taps: string;
      swipes: string;
      [name: string]: string;
    }

    const verbs: InteractionVerbs = {
      opens: "open",
      clicks: "click",
      "double-clicks": "double-click",
      fills: "fill",
      types: "type",
      presses: "press",
      checks: "check",
      unchecks: "uncheck",
      selects: "select",
      hovers: "hover",
      drags: "drag",
      attaches: "attach",
      taps: "tap",
      swipes: "swipe",
    };

    return phrase.replace(/^\S+/, (verb) => {
      const bare = verbs[verb];

      if (!bare) throw new Error(`Unknown step verb: ${verb}`);

      return `may ${bare}`;
    });
  };

  const recordAssertion = (
    assertion:
      | {
          matcher: string;
          phrase: string | undefined;
          human?: boolean;
          precondition?: boolean;
        }
      | undefined,
    node: ts.Node,
  ) => {
    if (!assertion) return;
    assertions.push(assertion.matcher);

    if (assertion.phrase) {
      recordOutcome(node, assertion.phrase, assertion.precondition);

      if (assertion.human) preferredOutcomes.push(assertion.phrase);
      expectations.push(assertion.phrase);
      outcomes.push(assertion.phrase);
      describedAssertions += 1;
    }
  };

  const visit = (node: ts.Node): void => {
    if (script?.skipDeclaration(node)) return;

    recordAssertion(script?.guardAssertion(node), node);
    followScriptFunction(node, script, {
      visit,
      reached,
      activeHelpers,
      helperNames,
    });

    let titleStep: (typeof steps)[number] | undefined;
    const firstInside = steps.length;

    if (!drivesBrowser && ts.isIdentifier(node) && isBrowserBinding?.(node)) {
      // A type annotation alone does not drive a browser.
      let parent = node.parent;

      while (parent && parent !== body && !ts.isTypeNode(parent))
        parent = parent.parent;

      if (!parent || parent === body) drivesBrowser = true;
    }

    if (ts.isCallExpression(node)) {
      const name = calledName(node.expression);

      const namedCheck = script?.namedCheck(node);

      // A test.step title is the author's own English for that part of the
      // journey; keep it as a step, then read the actions inside it.
      if (namedCheck?.kind === "outcome")
        recordAssertion(
          {
            matcher: "check",
            phrase: namedCheck.phrase,
            human: !namedCheck.source,
          },
          node,
        );

      const stepTitle = bodyStepTitle(node, namedCheck);

      if (stepTitle) {
        titleStep = { phrase: stepTitle, semantic: true, title: true };
        steps.push(titleStep);
      }

      const helper = scriptHelper(node, {
        helpers,
        namedCheck: !!namedCheck,
        depth: activeHelpers.size,
        script,
      });

      if (helper && name && !activeHelpers.has(helper)) {
        const beforeInteractions = interactions.length;
        const beforeAssertions = assertions.length;

        const setupCandidate =
          activeHelpers.size === 0 &&
          steps.length === 0 &&
          node.arguments.some(
            (argument) => ts.isIdentifier(argument) && argument.text === "page",
          );

        reached.add(helper);

        const branched =
          activeHelpers.size > 0 && inBranch(node, activeHelpers);

        activeHelpers.add(helper);

        if (branched) conditionalDepth += 1;
        helperNames.push(name);
        visit(helper);
        helperNames.pop();

        if (branched) conditionalDepth -= 1;
        activeHelpers.delete(helper);

        if (
          setupCandidate &&
          name &&
          !setup.includes(name) &&
          steps.length === 0 &&
          interactions.length === beforeInteractions &&
          assertions.length === beforeAssertions
        )
          setup.push(name);
      }

      if (
        name &&
        INTERACTIONS.has(name) &&
        !namedCheck &&
        (!script || ts.isPropertyAccessExpression(node.expression))
      ) {
        drivesBrowser = true;
        describedAssertions -= waits.discard();
        interactions.push(name);
        const step = stepPhrase(name, node);

        if (step) {
          if (
            conditionalDepth > 0 ||
            (activeHelpers.size > 0 && inBranch(node, activeHelpers))
          )
            step.phrase = mayPhrase(step.phrase);
          const helper = stepHelperName(node, script, helperNames);
          steps.push({ ...step, ...(helper ? { helper } : {}) });
        }
      }

      if (name === "waitForTimeout") arbitraryWait = true;
      const dotted = dottedName(node.expression);

      // `f.call(...)` and `f.apply(...)` run `f`; `f.bind(...)` only makes a new function.
      const parts =
        dotted &&
        dotted.length > 1 &&
        ["call", "apply"].includes(dotted.at(-1)!)
          ? dotted.slice(0, -1)
          : dotted;

      if (
        parts &&
        isNodeAssertCall(parts, script?.assertNames(node) ?? nodeAssertNames)
      ) {
        nodeAssertCall = true;

        const assertion = inspectNodeAssertion(
          node,
          parts,
          parts === dotted,
          script,
        );

        recordAssertion(assertion, node);
      }

      if (
        name === "waitFor" &&
        ts.isPropertyAccessExpression(node.expression) &&
        locatorSubject(node.expression.expression)
      ) {
        drivesBrowser = true;
        const target = describeTarget(node.expression.expression);

        const options = node.arguments[0]
          ? optionsLiteral(node.arguments[0])
          : undefined;

        let state: string | undefined =
          !node.arguments[0] || options ? "visible" : undefined;

        for (const property of options?.properties ?? []) {
          if (
            ts.isSpreadAssignment(property) ||
            ts.isComputedPropertyName(property.name)
          ) {
            state = undefined;
          } else if (
            (ts.isIdentifier(property.name) ||
              ts.isStringLiteral(property.name)) &&
            property.name.text === "state"
          ) {
            state =
              ts.isPropertyAssignment(property) &&
              ts.isStringLiteral(property.initializer)
                ? property.initializer.text
                : undefined;
          }
        }

        const matcher =
          state === "visible"
            ? "toBeVisible"
            : state === "hidden"
              ? "toBeHidden"
              : state === "attached" || state === "detached"
                ? "toBeAttached"
                : undefined;

        waits.record(matcher);

        if (matcher) {
          assertions.push(matcher);

          const phrase = expectationPhrase(
            matcher,
            state === "detached",
            target,
            undefined,
          )!;

          recordOutcome(node, phrase);
          preferredOutcomes.push(phrase);
          expectations.push(phrase);
          outcomes.push(phrase);
          describedAssertions += 1;
        } else {
          assertions.push("waitFor");
          const outcome = `${target.text} state?`;
          unphrasedOutcomes.push(outcome);
          outcomes.push(outcome);
        }
      }

      if (name && SEMANTIC_LOCATORS.has(name)) {
        drivesBrowser = true;
        semanticLocators.push(name);
      }

      if (name === "locator" || name === "$" || name === "$$") {
        drivesBrowser = true;
        structuralSelector = true;
      }

      const expectCall = expectRoot(node);

      if (expectCall && ts.isPropertyAccessExpression(node.expression)) {
        const matcher = node.expression.name.text;
        assertions.push(matcher);
        const not = negatedMatcher(node);

        // toBeChecked({ indeterminate: true }) asserts the mixed state. Playwright
        // refuses `checked` beside it, so only .not negates it.
        const mixed =
          matcher === "toBeChecked"
            ? stateOption(node.arguments[0], "indeterminate", false)
            : false;

        const option = mixed ? undefined : STATE_OPTIONS.get(matcher);
        const state = option ? stateOption(node.arguments[0], option) : true;

        const unread =
          state === undefined
            ? option
            : mixed === undefined
              ? "indeterminate"
              : undefined;

        // Older capture phrased this call from its target and .not alone, so
        // keep those, to see the call lost, moved or negated.
        if (unread) {
          const outcome = `${expectedTarget(expectCall).text} ${not ? "not " : ""}${unread}?`;
          unphrasedOutcomes.push(outcome);
          outcomes.push(outcome);
        }

        const phrase =
          state === undefined || mixed === undefined
            ? undefined
            : expectationPhrase(
                matcher,
                state ? not : !not,
                expectedTarget(expectCall),
                node.arguments[0],
                mixed,
              );

        if (phrase) {
          recordOutcome(node, phrase);
          preferredOutcomes.push(phrase);
          expectations.push(phrase);
          outcomes.push(phrase);
          describedAssertions += 1;
        }

        if (
          matcher.startsWith("toHaveBeenCalled") ||
          matcher === "toHaveReturnedWith" ||
          (!OBSERVABLE_MATCHERS.has(matcher) &&
            !productAssertionTarget(
              expectCall.arguments[0],
              ts.isPropertyAccessExpression(expectCall.expression) &&
                expectCall.expression.name.text === "poll",
            ))
        ) {
          implementationAssertion = true;
        }
      }
    }

    ts.forEachChild(node, visit);

    if (
      titleStep &&
      steps
        .slice(firstInside)
        .some((step) => !step.title && step.phrase === titleStep.phrase)
    )
      titleStep.restated = true;
  };

  visit(body);

  for (const companion of script?.companions ?? []) {
    helperNames.push(companion.fileName);
    visit(companion);
    helperNames.pop();
  }

  const assertionCounts = unique(assertions).map(
    (name) => assertions.filter((value) => value === name).length,
  );

  // A test.step title can read the same as an action inside its own step.
  // That title is not counted, so wrapping or unwrapping the step is never a
  // repeat. Any other title counts as a written step, as before.
  const phrases = unique(steps.map((step) => step.phrase));

  const stepCounts = phrases.map(
    (phrase) =>
      steps.filter((step) => step.phrase === phrase && !step.restated).length,
  );

  const stepHelpers: Record<string, string> = {};

  for (const phrase of phrases) {
    const first = steps.find((step) => step.phrase === phrase && !step.title);

    if (first?.helper) stepHelpers[phrase] = first.helper;
  }

  return {
    interactions: unique(interactions),
    assertions: unique(assertions),
    ...(assertionCounts.some((count) => count > 1) ? { assertionCounts } : {}),
    semanticLocators: unique(semanticLocators),
    steps: phrases,
    ...(setup.length ? { setup } : {}),
    ...(stepCounts.some((count) => count > 1) ? { stepCounts } : {}),
    ...(Object.keys(stepHelpers).length ? { stepHelpers } : {}),
    expectations: unique(expectations),
    ...(script && preconditions.length
      ? { preconditions: unique(preconditions) }
      : {}),
    ...(script && preferredOutcomes.length
      ? { preferredOutcomes: unique(preferredOutcomes) }
      : {}),
    ...(unphrasedOutcomes.length
      ? { unphrasedOutcomes: unique(unphrasedOutcomes) }
      : {}),
    outcomes: unique(outcomes),
    reachedHelpers: [...reached],
    drivesBrowser,
    ...gradeBody({
      title,
      interactions,
      assertions,
      semanticLocators,
      stepCount: steps.length,
      semanticStepCount: steps.filter((step) => step.semantic).length,
      describedAssertions,
      nodeAssertCall,
      implementationAssertion,
      structuralSelector,
      arbitraryWait,
    }),
  };
}

export type ExtractedTests =
  | {
      parses: true;
      facts: TestFact[];
      unparsed: UnparsedTest[];
      // The line of the first test or suite whose title loops over an empty
      // list, so it yields no tests.
      emptyLoop?: number;
      // Tests read and left out because they do not drive a browser.
      plainTests?: number;
    }
  // A file that does not parse is not read at all: its one entry names the
  // line of its first syntax error.
  | { parses: false; facts: []; unparsed: [UnparsedTest] };

export type { ResolvedModule } from "./extract-source.js";

export type ExtractOptions = {
  // Resolves a relative import specifier of the file being read to the
  // source of that module at the same ref, so helper bodies can be followed.
  // Its `locate`, when present, names the same file without reading it, so a
  // script still links a file whose read gives no source, such as an empty one.
  resolve?: ((specifier: string) => ResolvedModule | undefined) & {
    locate?: (specifier: string) => string | undefined;
  };
  // When set, a file whose test function is not from a configured or relative
  // module keeps only tests that drive a browser.
  browserImports?: string[];
  scriptPatterns?: string[];
  // Paths that are test code by name or folder, so a script import is support.
  testLikePath?: (path: string) => boolean;
  scriptCompanions?: string[];
  onScriptSupport?: (path: string) => void;
};

export function moduleSpecifiers(
  path: string,
  source: string,
  options: { dynamic?: boolean } = {},
): string[] {
  return readModuleSpecifiers(path, source, {
    ...options,
    literal: literalText,
  });
}

// The relative modules a file takes `test` or `it` from under that local
// name, by a top-level `import` or a destructured `require`: where a spec
// gets its test function from a fixtures module.
export function testFunctionSpecifiers(path: string, source: string): string[] {
  const specifiers: string[] = [];

  const take = (specifier: string | undefined, names: string[]) => {
    if (
      specifier?.startsWith(".") &&
      names.some((name) => TEST_CALLS.has(name))
    )
      specifiers.push(specifier);
  };

  for (const statement of parse(path, source).statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;

      if (!clause || clause.isTypeOnly) continue;

      const named =
        clause.namedBindings && ts.isNamedImports(clause.namedBindings)
          ? clause.namedBindings.elements
              .filter((element) => !element.isTypeOnly)
              .map((element) => element.name.text)
          : [];

      take(literalText(statement.moduleSpecifier), [
        ...(clause.name ? [clause.name.text] : []),
        ...named,
      ]);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const call = declaration.initializer;

        if (
          call &&
          ts.isCallExpression(call) &&
          ts.isIdentifier(call.expression) &&
          call.expression.text === "require" &&
          ts.isObjectBindingPattern(declaration.name)
        )
          take(
            literalText(call.arguments[0]),
            declaration.name.elements.flatMap((element) =>
              ts.isIdentifier(element.name) ? [element.name.text] : [],
            ),
          );
      }
    }
  }

  return unique(specifiers);
}

function browserBindings(
  sourceFile: ts.SourceFile,
  specifiers: string[],
): Set<string> {
  const names = new Set<string>();

  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;

      if (
        !clause ||
        clause.isTypeOnly ||
        !specifiers.includes(literalText(statement.moduleSpecifier) ?? "")
      )
        continue;

      if (clause.name) names.add(clause.name.text);
      const bound = clause.namedBindings;

      if (bound && ts.isNamespaceImport(bound)) names.add(bound.name.text);

      if (bound && ts.isNamedImports(bound))
        for (const element of bound.elements)
          if (!element.isTypeOnly) names.add(element.name.text);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        const call = declaration.initializer;

        if (
          call &&
          ts.isCallExpression(call) &&
          ts.isIdentifier(call.expression) &&
          call.expression.text === "require" &&
          specifiers.includes(literalText(call.arguments[0]) ?? "") &&
          ts.isObjectBindingPattern(declaration.name)
        )
          for (const element of declaration.name.elements)
            if (ts.isIdentifier(element.name)) names.add(element.name.text);
      }
    }
  }

  // A dynamic import inside a test body binds names too.
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      let call = unwrapped(node.initializer);

      if (ts.isAwaitExpression(call)) call = unwrapped(call.expression);

      if (
        ts.isCallExpression(call) &&
        call.expression.kind === ts.SyntaxKind.ImportKeyword &&
        specifiers.includes(literalText(call.arguments[0]) ?? "")
      ) {
        if (ts.isObjectBindingPattern(node.name)) {
          for (const element of node.name.elements)
            if (ts.isIdentifier(element.name)) names.add(element.name.text);
        } else if (ts.isIdentifier(node.name)) names.add(node.name.text);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return names;
}

const HELPER_DEPTH = 4;

const RESERVED_RECEIVERS = new Set([
  "page",
  "context",
  "browser",
  "expect",
  "test",
  "request",
]);

type HelperIndex = Map<string, ts.Node>;

// Functions and class methods a test may call: local ones in the spec file
// plus those exported by relatively imported modules, followed to a bounded
// depth. Names only; a call is matched by name, then read as if inlined.
function indexHelpers(
  sourceFile: ts.SourceFile,
  resolve: ExtractOptions["resolve"],
  index: HelperIndex = new Map(),
  seen = new Set<string>([sourceFile.fileName]),
  depth = 0,
  context: { aliases: [string, string][]; runtime?: boolean } = { aliases: [] },
): HelperIndex {
  const { aliases } = context;

  const record = (name: string | undefined, body: ts.Node | undefined) => {
    if (name && body && !index.has(name)) index.set(name, body);
  };

  // A space keeps this module's default export separate from callable names.
  const defaultKey = `default ${sourceFile.fileName}`;
  let defaultName: string | undefined;

  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      record(statement.name?.text, functionBody(statement));

      if (
        statement.modifiers?.some(
          (m) => m.kind === ts.SyntaxKind.DefaultKeyword,
        )
      )
        record(defaultKey, functionBody(statement));
    }

    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expression = unwrapped(statement.expression);
      record(defaultKey, functionBody(expression));

      if (ts.isIdentifier(expression)) defaultName = expression.text;
    }

    if (ts.isVariableStatement(statement))
      for (const declaration of statement.declarationList.declarations)
        if (ts.isIdentifier(declaration.name) && declaration.initializer)
          record(declaration.name.text, functionBody(declaration.initializer));

    if (ts.isClassDeclaration(statement))
      for (const member of statement.members)
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name))
          record(member.name.text, functionBody(member));
  }

  if (defaultName) record(defaultKey, index.get(defaultName));

  if (!resolve || depth >= HELPER_DEPTH) return index;
  const paths = new Map<string, string>();

  const specifiers = context.runtime
    ? runtimeModuleSpecifiers(sourceFile)
    : sourceModuleSpecifiers(sourceFile, { literal: literalText });

  for (const specifier of specifiers)
    if (specifier.startsWith(".")) {
      const resolved = resolve(specifier);

      if (!resolved) continue;
      paths.set(specifier, resolved.path);

      if (seen.has(resolved.path)) continue;
      seen.add(resolved.path);
      indexHelpers(
        resolved.parsed ?? parse(resolved.path, resolved.source),
        (inner) =>
          context.runtime && inner.startsWith("/")
            ? resolve(inner)
            : resolveRelative(resolved.path, inner, resolve),
        index,
        seen,
        depth + 1,
        context,
      );
    }

  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = literalText(statement.moduleSpecifier);
    const path = specifier && paths.get(specifier);
    const clause = statement.importClause;

    if (!path || !clause || clause.isTypeOnly) continue;

    if (clause.name) aliases.push([clause.name.text, `default ${path}`]);

    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings))
      for (const element of clause.namedBindings.elements)
        if (!element.isTypeOnly && element.propertyName)
          aliases.push([element.name.text, element.propertyName.text]);
  }

  // Existing declarations keep priority over aliases from every module.
  if (depth === 0)
    for (const [name, imported] of aliases) record(name, index.get(imported));

  return index;
}

// A helper module's own relative imports are resolved against that module's
// directory; the caller's resolver only knows the spec file's directory.

function helperCall(
  node: ts.CallExpression,
  helpers: HelperIndex,
): ts.Node | undefined {
  const callee = node.expression;

  if (ts.isIdentifier(callee)) return helpers.get(callee.text);

  if (ts.isPropertyAccessExpression(callee)) {
    const receiver = callee.expression;

    const plainReceiver =
      (ts.isIdentifier(receiver) && !RESERVED_RECEIVERS.has(receiver.text)) ||
      ts.isNewExpression(receiver) ||
      receiver.kind === ts.SyntaxKind.ThisKeyword;

    if (plainReceiver && !INTERACTIONS.has(callee.name.text))
      return helpers.get(callee.name.text);
  }

  return undefined;
}

// Unknown differs from a known undefined: only the latter can use a ?? fallback.
const UNKNOWN_TITLE = Symbol("unknown title value");

type TitleValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ts.ObjectLiteralExpression
  | ts.ArrayLiteralExpression
  | typeof UNKNOWN_TITLE;

type TitleBindings = Map<string, TitleValue>;

type LoopBindings = Map<ts.Node, TitleBindings>;

type ExpandedTitle = {
  title: string;
  bindings: TitleBindings;
  loops: LoopBindings;
};

const TITLE_LIMIT = 50;
const TITLE_DEPTH = 20;

function titlePropertyName(name: ts.Node): string | undefined {
  return ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name)
    ? name.text
    : undefined;
}

function titleProperty(value: TitleValue, key: string): TitleValue {
  if (value === null || typeof value !== "object") return UNKNOWN_TITLE;

  if (ts.isArrayLiteralExpression(value)) {
    if (
      !/^(0|[1-9][0-9]*)$/.test(key) ||
      value.elements.some(ts.isSpreadElement)
    )
      return UNKNOWN_TITLE;
    const element = value.elements[Number(key)];

    return element ? titleValue(element) : undefined;
  }

  let result: TitleValue = Object.hasOwn(Object.prototype, key)
    ? UNKNOWN_TITLE
    : undefined;

  for (const property of value.properties) {
    const name = property.name && titlePropertyName(property.name);

    if (name === undefined || name === "__proto__") return UNKNOWN_TITLE;

    if (name !== key) continue;
    result = ts.isPropertyAssignment(property)
      ? titleValue(property.initializer)
      : UNKNOWN_TITLE;
  }

  return result;
}

function unchangedJson(sourceFile: ts.SourceFile): boolean {
  if (declarationCount(sourceFile, "JSON") !== 0) return false;
  let safe = true;

  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === "JSON" && !propertyName(node)) {
      const property = node.parent;
      safe &&=
        ts.isPropertyAccessExpression(property) &&
        property.expression === node &&
        ts.isCallExpression(property.parent) &&
        property.parent.expression === property;
    }

    if (safe) ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return safe;
}

// This is a syntax reader, not a JavaScript interpreter. Objects stay as AST
// nodes so an unrelated callback or regex never needs to be read or run.
function titleValue(
  expression: ts.Expression,
  values: TitleBindings = new Map(),
  depth = 0,
): TitleValue {
  if (depth > TITLE_DEPTH) return UNKNOWN_TITLE;
  const node = unwrapped(expression);
  const read = (child: ts.Expression) => titleValue(child, values, depth + 1);

  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;

  if (ts.isNumericLiteral(node)) return Number(node.text);

  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;

  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;

  if (node.kind === ts.SyntaxKind.NullKeyword) return null;

  if (ts.isIdentifier(node)) {
    if (values.has(node.text)) return values.get(node.text);

    if (
      node.text === "undefined" &&
      declarationCount(node.getSourceFile(), node.text) === 0
    )
      return undefined;

    return UNKNOWN_TITLE;
  }

  if (ts.isObjectLiteralExpression(node) || ts.isArrayLiteralExpression(node))
    return node;

  if (ts.isPropertyAccessExpression(node))
    return titleProperty(read(node.expression), node.name.text);

  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  ) {
    const left = read(node.left);

    return left === null || left === undefined ? read(node.right) : left;
  }

  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;

    for (const span of node.templateSpans) {
      const value = read(span.expression);

      if (!titleScalar(value)) return UNKNOWN_TITLE;
      text += String(value) + span.literal.text;
    }

    return text;
  }

  if (
    ts.isCallExpression(node) &&
    node.arguments.length === 1 &&
    dottedName(node.expression)?.join(".") === "JSON.stringify" &&
    unchangedJson(node.getSourceFile())
  ) {
    const value = read(node.arguments[0]!);

    if (titleScalar(value)) return JSON.stringify(value);
  }

  return UNKNOWN_TITLE;
}

function titleScalar(
  value: TitleValue,
): value is string | number | boolean | null | undefined {
  return (
    value !== UNKNOWN_TITLE && (value === null || typeof value !== "object")
  );
}

function bindTitleItem(
  name: ts.BindingName,
  value: TitleValue,
  values: TitleBindings,
): void {
  if (ts.isIdentifier(name)) {
    values.set(name.text, value);

    return;
  }

  name.elements.forEach((element, index) => {
    if (ts.isOmittedExpression(element)) return;

    const key = ts.isArrayBindingPattern(name)
      ? String(index)
      : titlePropertyName(element.propertyName ?? element.name);

    let bound =
      element.dotDotDotToken || key === undefined
        ? UNKNOWN_TITLE
        : titleProperty(value, key);

    if (bound === undefined && element.initializer)
      bound = titleValue(element.initializer);
    bindTitleItem(element.name, bound, values);
  });
}

type TitleLoop = {
  node: ts.Node;
  name: ts.BindingName;
  expression: ts.Expression;
  body: ts.Node;
};

function titleLoop(node: ts.Node): TitleLoop | undefined {
  if (
    ts.isForOfStatement(node) &&
    ts.isVariableDeclarationList(node.initializer)
  ) {
    const name = node.initializer.declarations[0]?.name;

    if (name)
      return { node, name, expression: node.expression, body: node.statement };
  }

  if (
    (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
    ts.isCallExpression(node.parent) &&
    ts.isPropertyAccessExpression(node.parent.expression) &&
    node.parent.expression.name.text === "forEach" &&
    node.parent.arguments[0] === node
  ) {
    const name = node.parameters[0]?.name;

    if (name)
      return {
        node,
        name,
        expression: node.parent.expression.expression,
        body: node.body,
      };
  }

  return undefined;
}

// Refuse writes, aliases, escapes and nearer declarations before tests are
// registered. Test callbacks run later and may legitimately use the row.
// A primitive row cannot be changed through an alias or a call.
function unchangedTitleLoop(loop: TitleLoop, primitive = false): boolean {
  const names: TitleBindings = new Map();
  bindTitleItem(loop.name, UNKNOWN_TITLE, names);
  let safe = true;

  const visit = (node: ts.Node): void => {
    if (!safe) return;

    if (
      ts.isCallExpression(node) &&
      classifyCall(node.expression)?.kind === "test"
    )
      return;

    if (ts.isIdentifier(node) && names.has(node.text) && !propertyName(node)) {
      let use: ts.Node = node;

      while (
        ((ts.isPropertyAccessExpression(use.parent) ||
          ts.isElementAccessExpression(use.parent)) &&
          use.parent.expression === use) ||
        ts.isAsExpression(use.parent) ||
        ts.isParenthesizedExpression(use.parent) ||
        ts.isSatisfiesExpression(use.parent)
      )
        use = use.parent;
      const parent = use.parent;

      if (
        (ts.isBinaryExpression(parent) &&
          parent.left === use &&
          parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
          parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
        ts.isDeleteExpression(parent) ||
        ts.isPostfixUnaryExpression(parent) ||
        (ts.isPrefixUnaryExpression(parent) &&
          (parent.operator === ts.SyntaxKind.PlusPlusToken ||
            parent.operator === ts.SyntaxKind.MinusMinusToken)) ||
        ((ts.isVariableDeclaration(parent) ||
          ts.isBindingElement(parent) ||
          ts.isParameter(parent)) &&
          (!primitive || parent.name === use)) ||
        (!primitive &&
          (ts.isCallExpression(parent) ||
            ts.isNewExpression(parent) ||
            ts.isShorthandPropertyAssignment(parent)))
      )
        safe = false;
    }

    ts.forEachChild(node, visit);
  };

  visit(loop.body);

  return safe;
}

// Only an array's declaration, aliases, loop receivers and, for primitive rows,
// property reads can use its name. A write or an escape could change its rows.
function onlyLoopArrayUses(
  sourceFile: ts.SourceFile,
  declared: ts.Identifier,
  primitive: boolean,
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(declared) || seen.size >= TITLE_DEPTH) return false;
  seen.add(declared);
  let safe = true;

  const visit = (node: ts.Node): void => {
    if (!safe) return;

    if (
      ts.isIdentifier(node) &&
      node !== declared &&
      node.text === declared.text &&
      !propertyName(node)
    ) {
      let use: ts.Node = node;

      while (
        ts.isAsExpression(use.parent) ||
        ts.isParenthesizedExpression(use.parent) ||
        ts.isSatisfiesExpression(use.parent)
      )
        use = use.parent;
      const parent = use.parent;

      const loop = ts.isForOfStatement(parent)
        ? titleLoop(parent)
        : ts.isPropertyAccessExpression(parent) &&
            ts.isCallExpression(parent.parent) &&
            parent.parent.arguments[0]
          ? titleLoop(parent.parent.arguments[0])
          : undefined;

      safe =
        (loop !== undefined &&
          unchangedTitleLoop(loop, primitive) &&
          ((ts.isForOfStatement(parent) && parent.expression === use) ||
            (ts.isPropertyAccessExpression(parent) &&
              parent.expression === use &&
              parent.name.text === "forEach"))) ||
        (ts.isVariableDeclaration(parent) &&
          parent.initializer === use &&
          ts.isIdentifier(parent.name) &&
          !!(parent.parent.flags & ts.NodeFlags.Const) &&
          onlyLoopArrayUses(
            sourceFile,
            parent.name,
            primitive,
            new Set(seen),
          )) ||
        (primitive && arrayPropertyRead(use));
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);

  return safe;
}

function arrayPropertyRead(use: ts.Node): boolean {
  const read = use.parent;

  if (
    !(
      ts.isPropertyAccessExpression(read) || ts.isElementAccessExpression(read)
    ) ||
    read.expression !== use ||
    (ts.isPropertyAccessExpression(read) && read.name.text === "forEach")
  )
    return false;
  const parent = read.parent;

  return !(
    ((ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
      parent.expression === read) ||
    (ts.isBinaryExpression(parent) &&
      parent.left === read &&
      parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
    ts.isDeleteExpression(parent) ||
    ts.isPostfixUnaryExpression(parent) ||
    (ts.isPrefixUnaryExpression(parent) &&
      (parent.operator === ts.SyntaxKind.PlusPlusToken ||
        parent.operator === ts.SyntaxKind.MinusMinusToken))
  );
}

function primitiveRows(items: readonly ts.Expression[]): boolean {
  return items.every((item) => titleScalar(titleValue(item)));
}

function arrayValues(
  expression: ts.Expression,
  sourceFile: ts.SourceFile,
  resolve: ExtractOptions["resolve"],
  seen = new Set<ts.Node>(),
  exported = false,
): readonly ts.Expression[] | undefined {
  const target = unwrapped(expression);

  if (seen.has(target) || seen.size >= TITLE_DEPTH) return undefined;
  seen.add(target);

  if (ts.isArrayLiteralExpression(target))
    return target.elements.length <= TITLE_LIMIT &&
      !target.elements.some(ts.isSpreadElement)
      ? target.elements
      : undefined;

  if (
    !ts.isIdentifier(target) ||
    declarationCount(sourceFile, target.text) !== 1
  )
    return undefined;

  for (const statement of sourceFile.statements) {
    if (
      ts.isVariableStatement(statement) &&
      (!exported ||
        (statement.declarationList.flags & ts.NodeFlags.Const &&
          statement.modifiers?.some(
            (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
          )))
    )
      for (const declaration of statement.declarationList.declarations)
        if (
          ts.isIdentifier(declaration.name) &&
          declaration.name.text === target.text &&
          declaration.initializer
        ) {
          const items = arrayValues(
            declaration.initializer,
            sourceFile,
            resolve,
            seen,
          );

          return items &&
            onlyLoopArrayUses(
              sourceFile,
              declaration.name,
              primitiveRows(items),
            )
            ? items
            : undefined;
        }

    if (
      !exported &&
      resolve &&
      ts.isImportDeclaration(statement) &&
      !statement.importClause?.isTypeOnly
    ) {
      const specifier = literalText(statement.moduleSpecifier);
      const imports = statement.importClause?.namedBindings;

      if (
        !specifier?.startsWith(".") ||
        !imports ||
        !ts.isNamedImports(imports)
      )
        continue;

      const imported = imports.elements.find(
        (item) => item.name.text === target.text && !item.isTypeOnly,
      );

      if (!imported) continue;
      const module = resolve(specifier);

      if (!module) return undefined;
      const parsed = parse(module.path, module.source);

      if (firstSyntaxError(parsed)) return undefined;
      const name = (imported.propertyName ?? imported.name).text;

      for (const item of parsed.statements)
        if (ts.isVariableStatement(item))
          for (const declaration of item.declarationList.declarations)
            if (
              ts.isIdentifier(declaration.name) &&
              declaration.name.text === name
            ) {
              const items = arrayValues(
                declaration.name,
                parsed,
                undefined,
                seen,
                true,
              );

              return items &&
                onlyLoopArrayUses(
                  sourceFile,
                  imported.name,
                  primitiveRows(items),
                )
                ? items
                : undefined;
            }
    }
  }

  return undefined;
}

// Expand each loop once, then read the whole title. Two fields from one row
// must never form a Cartesian product. Suite children keep that same row.
function expandTitle(
  node: ts.Expression | undefined,
  sourceFile: ts.SourceFile,
  resolve: ExtractOptions["resolve"],
  inherited: LoopBindings,
): ExpandedTitle[] | undefined {
  if (
    !node ||
    !(
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateExpression(node)
    )
  )
    return undefined;
  const names = new Set<string>();

  const collect = (child: ts.Node): void => {
    if (ts.isIdentifier(child) && !propertyName(child)) names.add(child.text);
    ts.forEachChild(child, collect);
  };

  collect(node);
  const loops: TitleLoop[] = [];

  for (
    let parent: ts.Node | undefined = node.parent;
    parent;
    parent = parent.parent
  ) {
    const loop = titleLoop(parent);

    if (!loop) continue;
    const declared = new Map<string, TitleValue>();
    bindTitleItem(loop.name, UNKNOWN_TITLE, declared);

    if (![...declared.keys()].some((key) => names.has(key))) continue;

    for (const key of declared.keys()) names.delete(key);
    loops.unshift(loop);
  }

  let environments: LoopBindings[] = [new Map(inherited)];

  for (const loop of loops) {
    if (inherited.has(loop.node)) continue;
    const items = arrayValues(loop.expression, sourceFile, resolve);

    if (
      !items ||
      environments.length * items.length > TITLE_LIMIT ||
      !unchangedTitleLoop(loop, primitiveRows(items))
    )
      return undefined;
    environments = environments.flatMap((environment) =>
      items.map((item) => {
        const values: TitleBindings = new Map();
        bindTitleItem(loop.name, titleValue(item), values);

        return new Map([...environment, [loop.node, values]]);
      }),
    );
  }

  const titles: ExpandedTitle[] = [];

  for (const environment of environments) {
    const values: TitleBindings = new Map();

    for (const loop of environment.values())
      for (const [key, value] of loop) values.set(key, value);
    const title = titleValue(node, values);

    if (typeof title !== "string") return undefined;
    titles.push({ title, bindings: values, loops: environment });
  }

  return titles;
}

// Body wording keeps the existing primitive bindings only. A local declaration
// or write makes even those values unknown; object fields remain title-only.
function bodyTitleBindings(
  body: ts.Node,
  values: TitleBindings,
): Map<string, string> {
  const readable = new Map<string, string>();

  for (const [name, value] of values)
    if (
      titleScalar(value) &&
      value !== undefined &&
      declarationCount(body, name) === 0
    )
      readable.set(name, String(value));

  const forget = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && !propertyName(node))
      readable.delete(node.text);
    ts.forEachChild(node, forget);
  };

  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    )
      forget(node.left);

    if (
      ts.isPostfixUnaryExpression(node) ||
      (ts.isPrefixUnaryExpression(node) &&
        (node.operator === ts.SyntaxKind.PlusPlusToken ||
          node.operator === ts.SyntaxKind.MinusMinusToken))
    )
      forget(node.operand);
    ts.forEachChild(node, visit);
  };

  visit(body);

  return readable;
}

export type ScriptBodyOptions = {
  onEvidence?: (node: ts.Node) => void;
  localFile: (node: ts.Node) => boolean;
  companions?: ts.SourceFile[];
  guardAssertion: (
    node: ts.Node,
  ) => { matcher: string; phrase: string } | undefined;
  skipDeclaration: (node: ts.Node) => boolean;
  namedCheck: (
    node: ts.CallExpression,
  ) =>
    | { kind: "step" | "outcome" | "ignored"; phrase: string; source?: boolean }
    | undefined;
  localFunctions: (node: ts.Node) => { body: ts.Node; name: string }[];
  assertNames: (node: ts.Node) => ReadonlySet<string>;
  companionPath: (node: ts.Node) => string | undefined;
  resolve?: ExtractOptions["resolve"];
  dataAssertion: (
    call: ts.CallExpression,
    parts: string[],
  ) =>
    | {
        matcher: string;
        phrase: string;
        human?: boolean;
        precondition?: boolean;
      }
    | undefined;
};

export function inspectScriptBody(
  sourceFile: ts.SourceFile,
  title: string,
  options: Omit<ScriptBodyOptions, "assertNames" | "companionPath">,
) {
  const helpers = indexHelpers(
    sourceFile,
    options.resolve,
    undefined,
    undefined,
    0,
    { aliases: [], runtime: true },
  );

  for (const companion of options.companions ?? [])
    for (const [name, body] of indexHelpers(
      companion,
      options.resolve &&
        ((specifier) =>
          resolveRelative(companion.fileName, specifier, options.resolve!)),
      undefined,
      undefined,
      0,
      { aliases: [], runtime: true },
    ))
      if (!helpers.has(name)) helpers.set(name, body);
  const names = new WeakMap<ts.SourceFile, Set<string>>();

  const assertNames = (node: ts.Node) => {
    const file = node.getSourceFile();

    if (!names.has(file)) names.set(file, nodeAssertBindings(file));

    return names.get(file)!;
  };

  const { outcomes, reachedHelpers, drivesBrowser, ...facts } = inspectBody(
    sourceFile,
    title,
    helpers,
    nodeAssertBindings(sourceFile),
    undefined,
    {
      ...options,
      assertNames,
      companionPath: (node) =>
        options.companions?.find((file) => file === node.getSourceFile())
          ?.fileName,
    },
  );

  void reachedHelpers;
  void drivesBrowser;

  return { outcomes, facts };
}

export const UNTITLED_TEST = "test has no title, so it has no test ID";

const UNTITLED_SUITE =
  "describe has no title, so its tests are read without it";

// Where the call that each unread entry came from starts and ends in the
// source extraction read, keyed by the entry, so capture compares that exact
// call between revisions (#641). An entry not read from a call has none.
const unreadCalls = new WeakMap<UnparsedTest, readonly [number, number]>();

export const unreadCallRange = (entry: UnparsedTest) => unreadCalls.get(entry);

export function extractTests(
  path: string,
  source: string,
  options: ExtractOptions = {},
): ExtractedTests {
  const sourceFile = parse(path, source);
  const syntaxError = firstSyntaxError(sourceFile);

  if (syntaxError)
    return {
      parses: false,
      facts: [],
      unparsed: [
        {
          path,
          line:
            sourceFile.getLineAndCharacterOfPosition(syntaxError.start).line +
            1,
          reason: "test file does not parse, so its tests cannot be read",
        },
      ],
    };
  const helpers = indexHelpers(sourceFile, options.resolve);
  const nodeAssertNames = nodeAssertBindings(sourceFile);
  let isBrowserBinding: ((node: ts.Identifier) => boolean) | undefined;

  if (options.browserImports) {
    const own = browserBindings(sourceFile, options.browserImports);

    const runnerOwned =
      [...TEST_CALLS].some((name) => own.has(name)) ||
      testFunctionSpecifiers(path, source).length > 0;

    if (!runnerOwned) {
      // Relative configured imports name files from the test's directory,
      // so the same string in a helper names a different file.
      const relativeSafe = options.browserImports.filter(
        (specifier) => !specifier.startsWith("."),
      );

      const memo = new WeakMap<ts.SourceFile, Set<string>>([[sourceFile, own]]);
      isBrowserBinding = (node) => {
        const file = node.getSourceFile();
        let names = memo.get(file);

        if (!names) {
          names = browserBindings(file, relativeSafe);
          memo.set(file, names);
        }

        return names.has(node.text);
      };
    }
  }

  const facts: TestFact[] = [];
  const isExpressionTest = expressionDeclarations(sourceFile);
  const expressionCalls = new Map<string, ts.CallExpression>();
  const unparsed: UnparsedTest[] = [];
  let emptyLoop: number | undefined;
  let plainTests = 0;

  const lineOf = (node: ts.Node) =>
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
    1;

  // A call inside a describe expanded over several rows is visited once per
  // row, but its empty title is one line of source, so it is listed once.
  const untitledCalls = new Set<ts.Node>();

  const noteCall = (node: ts.Node, reason: string) => {
    const entry = { path, line: lineOf(node), reason };
    unreadCalls.set(entry, [node.getStart(sourceFile), node.getEnd()]);
    unparsed.push(entry);
  };

  const noteUntitled = (node: ts.Node, reason: string) => {
    if (untitledCalls.has(node)) return;
    untitledCalls.add(node);
    noteCall(node, reason);
  };

  const visit = (
    node: ts.Node,
    suite: string[],
    scope: ScopeSkip,
    loops: LoopBindings = new Map(),
  ): void => {
    if (ts.isCallExpression(node)) {
      const call = classifyCall(node.expression);

      const titles = call
        ? expandTitle(node.arguments[0], sourceFile, options.resolve, loops)
        : undefined;

      const callback = node.arguments.find(
        (argument) =>
          ts.isArrowFunction(argument) || ts.isFunctionExpression(argument),
      );

      const isTest = call?.kind === "test";
      const isSuite = call?.kind === "suite";

      if ((isTest || isSuite) && titles?.length === 0)
        emptyLoop ??= lineOf(node);

      // Keep unread titles when the call might declare a named test or suite.
      // Traversal below still uses the existing dynamic suite path.
      if ((isTest || isSuite) && node.arguments.length && !titles) {
        const unnamedSuite =
          isSuite &&
          callback &&
          node.arguments.length === 1 &&
          ts.isBlock(callback.body) &&
          isPlaywrightTest(node.expression);

        if (isTest && isAnnotation(node)) {
          // Suppress the title warning, but still visit the arguments.
          ts.forEachChild(node, (child) => visit(child, suite, scope, loops));

          return;
        }

        if (!unnamedSuite)
          noteCall(
            node,
            `dynamic ${isTest ? "test" : "suite"} title cannot be read statically`,
          );

        if (isSuite && callback) {
          const inner = suiteSkip(call.modifiers, callback.body, scope);

          ts.forEachChild(callback.body, (child) =>
            visit(child, [...suite, "(dynamic suite)"], inner, loops),
          );
        }

        return;
      }

      if (isTest && titles && !callback) {
        noteCall(
          node,
          "test body is not an inline function and cannot be read",
        );

        return;
      }

      if (isTest && titles && callback) {
        const skipped =
          notRunningModifier(call.modifiers) ??
          scope.skipped ??
          runtimeSkip(callback);

        // A test is skipped for certain or its skip state is unknown, not both.
        const skipUnknown = skipped ? undefined : scope.unknown;

        for (const { title, bindings: titleBindings } of titles) {
          bindings = bodyTitleBindings(callback, titleBindings);

          const { outcomes, reachedHelpers, drivesBrowser, ...inspected } =
            inspectBody(
              callback,
              title,
              helpers,
              nodeAssertNames,
              isBrowserBinding,
            );

          bindings = new Map();

          if (isBrowserBinding && !drivesBrowser) {
            plainTests += 1;
            continue;
          }

          // Playwright runs a test with an empty title, but a test ID needs
          // a title, so it stays unread.
          if (!title) {
            noteUntitled(node, UNTITLED_TEST);
            continue;
          }

          // The hash covers the test's text, the raw text of reached helpers
          // in its own file, and the facts read from imported helpers. An
          // imported helper's module is listed as a changed file, so a
          // refactor there does not mark the test unless its facts change.
          const sourceHash = createHash("sha256")
            .update(callback.getText(sourceFile))
            .update("\0")
            .update(skipped ?? skipUnknown ?? "")
            .update("\0")
            .update(
              JSON.stringify([
                inspected.interactions,
                inspected.assertions,
                inspected.steps,
                // The phrases alone when every outcome has one, as
                // before, so those tests keep their hash.
                outcomes,
                ...(inspected.assertionCounts
                  ? [inspected.assertionCounts]
                  : []),
                ...(inspected.stepCounts ? [inspected.stepCounts] : []),
              ]),
            );

          const localHelpers = reachedHelpers.filter(
            (helper) => helper.getSourceFile() === sourceFile,
          );

          if (localHelpers.length)
            sourceHash
              .update("\0")
              .update(
                localHelpers
                  .map((helper) => helper.parent.getText(sourceFile))
                  .join("\0"),
              );
          facts.push({
            id: stableTestId(path, suite, title),
            path,
            line: lineOf(node),
            title,
            suite,
            sourceHash: sourceHash.digest("hex"),
            ...inspected,
            // A skipped test's own text is unchanged by the skip when the
            // modifier sits on the call, so the hash must carry it too.
            ...(skipped ? { skipped } : {}),
            ...(skipUnknown ? { skipUnknown } : {}),
            source: sourceBlock(node, sourceFile),
          });
        }

        return;
      }

      // An empty describe title is listed once as unread, whether or not its
      // callback is inline.
      if (isSuite && titles?.some(({ title }) => !title))
        noteUntitled(node, UNTITLED_SUITE);

      if (isSuite && titles && callback) {
        const inner = suiteSkip(call.modifiers, callback.body, scope);

        // Playwright leaves a describe with an empty title out of the title
        // path, as it does an unnamed one, so its tests keep the outer suite.
        const body = callback.body;
        const direct = isExpressionTest(body);

        for (const { title, loops: titleLoops } of titles) {
          const path = title ? [...suite, title] : suite;

          if (direct) {
            const before = facts.length;
            visit(body, path, inner, titleLoops);

            for (const fact of facts.slice(before))
              expressionCalls.set(fact.id, body);
          } else {
            ts.forEachChild(body, (child) =>
              visit(child, path, inner, titleLoops),
            );
          }
        }

        return;
      }
    }

    ts.forEachChild(node, (child) => visit(child, suite, scope, loops));
  };

  visit(sourceFile, [], scopeSkip(sourceFile, "file"));

  // Identity is local to a revision. A changed assertion changes the hash,
  // not the identity. Never select a winner among duplicate declarations.
  const ambiguous = new Set<string>();

  if (expressionCalls.size) {
    const seen = new Set<string>();

    for (const { id } of facts) {
      const call = expressionCalls.get(id);

      if (call && seen.has(id) && !ambiguous.has(id)) {
        ambiguous.add(id);
        noteCall(call, "duplicate test title in the same suite is ambiguous");
      }

      seen.add(id);
    }
  }

  return {
    parses: true,
    facts: ambiguous.size
      ? facts.filter(({ id }) => !ambiguous.has(id))
      : facts,
    unparsed,
    ...(emptyLoop ? { emptyLoop } : {}),
    ...(plainTests ? { plainTests } : {}),
  };
}

export function extractTestFacts(
  path: string,
  source: string,
  options: ExtractOptions = {},
): TestFact[] {
  return extractTests(path, source, options).facts;
}
