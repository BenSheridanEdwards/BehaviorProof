import { SwiftCallbacks } from "./xcuitest-helpers.js";
import {
  repeatedSwiftGuard,
  SwiftControl,
  swiftBranch,
  type SwiftFlow,
} from "./xcuitest-flow.js";
import { swiftCondition } from "./xcuitest-conditions.js";
import {
  bindSwiftHelper,
  swiftAssignment,
  expireSwiftSavedReads,
  unstableSwift,
  swiftStatementsDeep,
} from "./xcuitest-bindings.js";
import type {
  SwiftBlocks,
  SwiftClass,
  SwiftMethod,
} from "./xcuitest-blocks.js";
import {
  isSwiftApp,
  isSwiftExpectationWait,
  swiftAssertion,
  swiftCalls,
  swiftInteraction,
  swiftLocator,
  swiftMay,
  type SwiftCall,
  type SwiftScope,
} from "./xcuitest-phrases.js";
import {
  SwiftProblem,
  type SwiftStatement,
  type SwiftToken,
} from "./xcuitest-scan.js";

export type SwiftInspection = {
  steps: Map<string, number>;
  assertions: Map<string, number>;
  interactions: Set<string>;
  expectations: Set<string>;
  semanticLocators: Set<string>;
  setup: Set<string>;
  stepHelpers: Record<string, string>;
  reached: Set<SwiftMethod>;
  cost: number;
  notes: Map<number, string>;
  skipped?: string;
  expectedFailure: boolean;
  unreadOutcome: boolean;
  localCalls: Set<string>;
  opaqueCall: boolean;
};

const READ_BOUND = 262_144;
const FILE_READ_BOUND = 2_097_152;
export const SWIFT_FILE_BOUND_REASON = "file inspection exceeds the read bound";

const add = (counts: Map<string, number>, name: string, count = 1) =>
  counts.set(name, (counts.get(name) ?? 0) + count);

const scopeCopy = (scope: SwiftScope): SwiftScope => ({
  ...scope,
  apps: new Set(scope.apps),
  values: new Map(scope.values),
  instances: new Map(scope.instances),
  decisions: new Map(scope.decisions),
  unstable: new Set(scope.unstable),
  shadowed: new Set(scope.shadowed),
  savedReads: new Set(scope.savedReads),
  testCases: new Set(scope.testCases),
  callbacks: new Set(scope.callbacks),
  localCallbacks: new Map(scope.localCallbacks),
});

function empty(): SwiftInspection {
  return {
    steps: new Map(),
    assertions: new Map(),
    interactions: new Set(),
    expectations: new Set(),
    semanticLocators: new Set(),
    setup: new Set(),
    stepHelpers: {},
    reached: new Set(),
    cost: 0,
    notes: new Map(),
    expectedFailure: false,
    unreadOutcome: false,
    localCalls: new Set(),
    opaqueCall: false,
  };
}

function charge(result: SwiftInspection, cost: number, line: number): void {
  result.cost += cost;

  if (result.cost > READ_BOUND)
    throw new SwiftProblem(line, "helper expansion exceeds the read bound");
}

function merge(
  result: SwiftInspection,
  child: SwiftInspection,
  conditional: boolean,
): void {
  for (const [step, count] of child.steps) {
    const phrase =
      conditional && !step.startsWith("may ") ? `may ${step}` : step;

    add(result.steps, phrase, count);

    if (Object.hasOwn(child.stepHelpers, step))
      result.stepHelpers[phrase] = child.stepHelpers[step]!;
  }

  for (const [name, count] of child.assertions)
    add(result.assertions, name, count);

  for (const item of child.interactions) result.interactions.add(item);

  for (const item of child.expectations)
    result.expectations.add(conditional ? swiftMay(item) : item);

  for (const item of child.semanticLocators) result.semanticLocators.add(item);

  for (const item of child.setup)
    result.setup.add(conditional ? `may ${item}` : item);

  for (const item of child.reached) result.reached.add(item);

  mergeNotes(result, child, conditional);
}

function mergeNotes(
  result: SwiftInspection,
  child: SwiftInspection,
  conditional: boolean,
): void {
  child.notes.forEach((reason, line) => result.notes.set(line, reason));
  result.expectedFailure ||= child.expectedFailure;
  result.unreadOutcome ||= child.unreadOutcome;
  result.opaqueCall ||= child.opaqueCall;

  for (const name of child.localCalls) result.localCalls.add(name);

  if (!conditional && child.skipped) result.skipped = child.skipped;
}

function withoutOutcomes(result: SwiftInspection): SwiftInspection {
  return { ...result, assertions: new Map(), expectations: new Set() };
}

function canFollow(
  call: SwiftCall,
  scope: SwiftScope,
  owner: SwiftClass,
): boolean {
  const receiver = call.receiver.map(({ text }) => text).join("");

  return receiver
    ? ["self", owner.name].includes(receiver)
    : !scope.shadowed.has(call.name);
}

function usedAsValue(tokens: SwiftToken[], asserted: boolean): boolean {
  return (
    asserted ||
    tokens.some(({ text }) => text === "=") ||
    ["return", "if", "guard", "while", "switch", "for"].includes(
      tokens[0]?.text ?? "",
    )
  );
}

function statementFlow(
  statement: SwiftStatement,
  scope: SwiftScope,
  result: SwiftInspection,
): SwiftFlow {
  const skip = swiftCalls(statement.tokens).find(({ name }) =>
    /^(?:XCTSkipIf|XCTSkipUnless)$/.test(name),
  );

  const decision = skip ? swiftCondition(skip.args[0] ?? [], scope) : false;

  const skips =
    skip?.name === "XCTSkipUnless"
      ? decision === false
      : Boolean(skip && decision === true);

  if (skips) result.skipped = `calls ${skip!.name} in its body`;

  return {
    exits:
      skips ||
      ["return", "throw", "continue", "break"].includes(
        statement.tokens[0]?.text ?? "",
      ),
    possibleExit: Boolean(skip && decision === undefined),
    possibleTail: Boolean(skip && decision === undefined),
  };
}

function tailIsPossible(
  statement: SwiftStatement,
  bodyFlow: SwiftFlow,
  nested: SwiftInspection,
  repeated: Set<SwiftStatement>,
): boolean {
  if (["for", "while", "repeat"].includes(statement.tokens[0]?.text ?? ""))
    return bodyFlow.possibleExit || bodyFlow.exits;

  if (nested.skipped && !nested.interactions.size) return false;

  const body = statement.body!.filter((item) => !repeated.has(item));

  const repeatsGuard =
    repeated.size > 0 &&
    body.every(
      (item) => item.tokens.length === 1 && item.tokens[0]?.text === "return",
    );

  return bodyFlow.exits && !repeatsGuard;
}

function record(
  call: SwiftCall,
  scope: SwiftScope,
  result: SwiftInspection,
): void {
  const query = swiftLocator(call.receiver, scope);

  if (query) result.semanticLocators.add(query);

  if (/^XCTAssert|^XCT(?:Fail|Unwrap)$/.test(call.name)) {
    add(result.assertions, call.name);
    result.expectations.add(swiftAssertion(call, scope));

    // Assertion subjects supply locators too.
    for (const arg of call.args.slice(0, 2)) {
      const subject = swiftLocator(arg, scope);

      if (subject) result.semanticLocators.add(subject);
    }
  } else if (isSwiftExpectationWait(call)) {
    add(result.assertions, call.name);
    result.expectations.add("expectations are fulfilled");
  } else if (call.name === "launch" && isSwiftApp(call.receiver, scope)) {
    result.interactions.add("launch");
  } else {
    const phrase = swiftInteraction(call, scope);

    if (!phrase) return;
    add(result.steps, phrase);
    result.interactions.add(call.name);

    if (scope.helper) result.stepHelpers[phrase] = scope.helper;
  }

  if (call.name === "launch") result.interactions.add("launch");
}

type Walk = {
  owner: SwiftClass;
  active: SwiftMethod[];
  result: SwiftInspection;
  suppressOutcomes?: boolean;
};

export class SwiftInspector {
  private readonly cache = new Map<SwiftMethod, Map<string, SwiftInspection>>();
  private readonly tokenCosts = new Map<SwiftStatement, number>();
  private work = 0;
  private readonly callbacks: SwiftCallbacks;

  private spend(cost: number, line: number): void {
    this.work += cost;

    if (this.work > FILE_READ_BOUND)
      throw new SwiftProblem(line, SWIFT_FILE_BOUND_REASON);
  }

  private tokenCost(statement: SwiftStatement): number {
    const cached = this.tokenCosts.get(statement);

    if (cached !== undefined) return cached;

    const cost =
      statement.tokens.reduce((sum, token) => sum + token.text.length, 0) +
      (statement.body ?? []).reduce(
        (sum, child) => sum + this.tokenCost(child),
        0,
      );

    this.tokenCosts.set(statement, cost);

    return cost;
  }
  constructor(
    private readonly index: SwiftBlocks,
    private readonly source: string,
    private readonly localHelper: (name: string) => boolean,
  ) {
    this.callbacks = new SwiftCallbacks(index, (method, owner) =>
      this.asserts(method, owner),
    );
  }

  private scope(method: SwiftMethod): SwiftScope {
    return {
      source: this.source,
      apps: new Set(["app", "self.app"]),
      values: new Map(),
      instances: new Map(),
      decisions: new Map(),
      unstable: unstableSwift(method),
      shadowed: new Set(),
      savedReads: new Set(),
      testCases: new Set(["self"]),
      callbacks: new Set(),
      localCallbacks: new Map(),
    };
  }

  private asserts(method: SwiftMethod, owner: SwiftClass): boolean {
    const result = empty();
    this.statements(method.statement.body ?? [], this.scope(method), {
      owner,
      active: [method],
      result,
    });

    return result.assertions.size > 0 || result.unreadOutcome;
  }

  read(method: SwiftMethod, owner: SwiftClass): SwiftInspection {
    this.spend(this.tokenCost(method.statement), method.statement.line);

    const scope = this.scope(method);

    const result = empty();
    const walk: Walk = { owner, active: [], result };

    for (const base of [...this.index.lineage(owner)].reverse()) {
      for (const field of base.fields) {
        this.spend(this.tokenCost(field), field.line);
        swiftAssignment(field.tokens, scope, result);
      }
    }

    for (const hook of this.index
      .lifecycle(owner)
      .filter(({ name }) => name.startsWith("setUp"))) {
      this.spend(this.tokenCost(hook.statement), hook.statement.line);
      scope.unstable = unstableSwift(hook);
      this.statements(hook.statement.body ?? [], scope, {
        ...walk,
        active: [hook],
      });
    }

    scope.unstable = unstableSwift(method);
    this.statements(method.statement.body ?? [], scope, {
      ...walk,
      active: [method],
    });

    for (const helper of result.reached)
      this.spend(this.tokenCost(helper.statement), helper.statement.line);

    if (result.expectedFailure) {
      result.unreadOutcome ||= result.assertions.size > 0;
      result.assertions.clear();
      result.expectations.clear();
      result.notes.set(
        method.statement.line,
        "expected to fail, so its outcomes are not counted",
      );
    }

    if (
      !result.assertions.size &&
      ([...result.localCalls].some(this.localHelper) || result.opaqueCall)
    )
      result.unreadOutcome = true;

    return result;
  }

  private unreadCall(call: SwiftCall, scope: SwiftScope, walk: Walk): void {
    this.callbacks
      .localNames(call, scope)
      .forEach((name) => walk.result.localCalls.add(name));

    if (this.callbacks.indirect(call, scope, walk.owner))
      walk.result.unreadOutcome = true;

    const known =
      /^(?:XCT(?:Assert\w*|Fail|Unwrap|Skip\w*|ExpectFailure)|XCUIApplication|print|sleep|expectation|waitFor(?:Non)?Existence)$/.test(
        call.name,
      ) ||
      isSwiftExpectationWait(call) ||
      Boolean(swiftInteraction(call, scope)) ||
      this.index.classes.has(call.name) ||
      (call.name === "launch" && isSwiftApp(call.receiver, scope));

    if (!known) walk.result.opaqueCall = true;
  }

  private follow(call: SwiftCall, scope: SwiftScope, walk: Walk): void {
    const owner = this.helperOwner(call, scope, walk.owner);

    if (!owner) {
      this.unreadCall(call, scope, walk);

      return;
    }

    const helper = this.index.helper(owner, call);

    if (!helper || walk.active.includes(helper)) {
      if (!helper && this.index.helpers(owner, call.name).length)
        walk.result.unreadOutcome = true;
      this.unreadCall(call, scope, walk);

      return;
    }

    if (walk.active.length > 4) {
      walk.result.notes.set(
        helper.statement.line,
        "helper proof exceeds the depth bound",
      );
      this.hashReachable(helper, walk);

      return;
    }

    const local = bindSwiftHelper(helper, call, scope);

    for (const [name, value] of local.values) {
      if (this.callbacks.carries(value, scope, walk.owner))
        local.callbacks.add(name);
    }

    const key = JSON.stringify([
      Boolean(walk.suppressOutcomes),
      owner.name,
      walk.active.slice(1).map((method) => method.statement.line),
      [...local.apps].sort(),
      [...local.callbacks].sort(),
      [...local.testCases].sort(),
      [...local.localCallbacks].map(([name, callbacks]) => [
        name,
        [...callbacks].sort(),
      ]),
      [...local.decisions].map(([name, tokens]) => [
        name,
        tokens.map(({ text }) => text),
      ]),
      [...local.values].map(([name, tokens]) => [
        name,
        tokens.map(({ text }) => text),
      ]),
      [...local.instances].map(([name, tokens]) => [
        name,
        tokens.map(({ text }) => text),
      ]),
    ]);

    const entries =
      this.cache.get(helper) ?? new Map<string, SwiftInspection>();

    let child = entries.get(key);

    if (!child) {
      child = empty();
      this.statements(helper.statement.body ?? [], local, {
        ...walk,
        owner,
        active: [...walk.active, helper],
        result: child,
      });
      entries.set(key, child);
      this.cache.set(helper, entries);
    }

    this.spend(child.cost * (helper.params.length + 1), helper.statement.line);
    charge(walk.result, child.cost, helper.statement.line);
    walk.result.reached.add(helper);
    merge(
      walk.result,
      walk.suppressOutcomes ? withoutOutcomes(child) : child,
      false,
    );
  }

  private helperOwner(
    call: SwiftCall,
    scope: SwiftScope,
    owner: SwiftClass,
  ): SwiftClass | undefined {
    if (canFollow(call, scope, owner)) return owner;

    const receiver =
      call.receiver.length === 1
        ? (scope.instances.get(call.receiver[0]!.text) ??
          scope.values.get(call.receiver[0]!.text) ??
          call.receiver)
        : call.receiver;

    const constructor = swiftCalls(receiver).find(
      ({ start, end }) => start === 0 && end === receiver.length - 1,
    );

    return constructor ? this.index.classes.get(constructor.name) : undefined;
  }

  private statement(
    statement: SwiftStatement,
    scope: SwiftScope,
    walk: Walk,
  ): void {
    const tokens = statement.tokens;
    this.spend(
      tokens.reduce((sum, token) => sum + token.text.length, 0),
      statement.line,
    );
    charge(
      walk.result,
      tokens.reduce((sum, token) => sum + token.text.length, 0),
      statement.line,
    );
    const found = swiftCalls(tokens);

    swiftAssignment(tokens, scope, walk.result);

    for (const call of found) {
      if (call.name === "XCTSkip" && tokens[0]?.text === "throw")
        walk.result.skipped = "throws XCTSkip in its body";

      if (call.name === "XCTExpectFailure") walk.result.expectedFailure = true;

      const containing = found.filter(
        (parent) => parent.start < call.start && parent.end >= call.end,
      );

      const asserted = containing.some(({ name }) =>
        /^XCTAssert|^XCTUnwrap$/.test(name),
      );

      const throwing = containing.some(
        ({ name }) => name === "XCTAssertThrowsError",
      );

      const waitValue =
        /^waitFor(?:Non)?Existence$/.test(call.name) &&
        usedAsValue(tokens, asserted);

      if (!waitValue) {
        const child = empty();

        const localWait =
          isSwiftExpectationWait(call) &&
          this.index.helpers(walk.owner, call.name).length > 0;

        if (!localWait) record(call, scope, child);

        merge(
          walk.result,
          walk.suppressOutcomes || throwing ? withoutOutcomes(child) : child,
          false,
        );
      }

      this.follow(call, scope, {
        ...walk,
        suppressOutcomes: Boolean(walk.suppressOutcomes || throwing),
      });
    }
  }

  private hashReachable(method: SwiftMethod, walk: Walk): void {
    const pending = [method];

    while (pending.length) {
      const next = pending.pop()!;

      if (walk.result.reached.has(next)) continue;
      this.spend(this.tokenCost(next.statement), next.statement.line);
      walk.result.reached.add(next);

      for (const statement of swiftStatementsDeep(next.statement.body ?? [])) {
        charge(
          walk.result,
          statement.tokens.reduce((sum, token) => sum + token.text.length, 0),
          statement.line,
        );

        for (const call of swiftCalls(statement.tokens)) {
          const receiver = call.receiver.map(({ text }) => text).join("");

          if (receiver && receiver !== "self") continue;

          const child = this.index.helper(walk.owner, call);

          if (child) pending.push(child);
        }
      }
    }
  }

  private branch(
    statement: SwiftStatement,
    scope: SwiftScope,
    walk: Walk,
    previous: boolean | undefined,
  ) {
    const branch = swiftBranch(statement, scope, previous);

    const flow: SwiftFlow = {
      exits: false,
      possibleExit: false,
      possibleTail: false,
    };

    if (!branch.read) return { ...branch, bodyExits: true, flow };

    if (branch.header || !branch.control)
      this.statement(statement, scope, walk);

    if (!branch.control) return this.closure(statement, scope, walk);

    const repeated = branch.certain
      ? new Set<SwiftStatement>()
      : repeatedSwiftGuard(statement);

    const nested = empty();
    const body = statement.body!.filter((item) => !repeated.has(item));
    const bodyFlow = this.statements(body, scope, { ...walk, result: nested });
    charge(walk.result, nested.cost, statement.line);
    merge(walk.result, nested, !branch.certain);
    flow.exits =
      bodyFlow.exits &&
      ((branch.certain && branch.exitsMethod) ||
        statement.tokens[0]?.text === "switch");
    flow.possibleExit =
      bodyFlow.possibleExit ||
      ((!branch.certain || branch.header) && bodyFlow.exits);
    flow.possibleTail =
      (!branch.certain || branch.header) &&
      tailIsPossible(statement, bodyFlow, nested, repeated);

    return { ...branch, bodyExits: bodyFlow.exits, flow };
  }

  private closure(statement: SwiftStatement, scope: SwiftScope, walk: Walk) {
    const called = swiftCalls(statement.tokens).some(({ name }) =>
      ["XCTAssertThrowsError", "XCTExpectFailure"].includes(name),
    );

    const asserts = swiftStatementsDeep(statement.body ?? []).some(
      ({ tokens }) =>
        tokens.some(({ text }) => /^XCTAssert|^XCTFail$/.test(text)),
    );

    const declaration = ["let", "var"].includes(
      statement.tokens[0]?.text ?? "",
    );

    const names = swiftStatementsDeep(statement.body ?? []).flatMap(
      ({ tokens }) =>
        swiftCalls(tokens).flatMap((call) =>
          this.callbacks.localNames(call, scope),
        ),
    );

    if (declaration) {
      if (asserts) scope.callbacks.add(statement.tokens[1]!.text);
      scope.localCallbacks.set(statement.tokens[1]!.text, new Set(names));
    } else {
      for (const name of names) walk.result.localCalls.add(name);

      if (!called && statement.tokens.length === 1)
        walk.result.opaqueCall = true;
    }

    if (called) this.statements(statement.body ?? [], scope, walk);
    else if (asserts && !declaration) walk.result.unreadOutcome = true;

    return {
      ...swiftBranch(statement, scope, undefined),
      certain: true,
      bodyExits: false,
      flow: { exits: false, possibleExit: false, possibleTail: false },
    };
  }

  private statements(
    statements: SwiftStatement[],
    scope: SwiftScope,
    walk: Walk,
  ): SwiftFlow {
    let previous: boolean | undefined;
    const control = new SwiftControl();

    for (const statement of statements) {
      if (!control.enter(statement)) continue;
      expireSwiftSavedReads(statement, scope);
      this.spend(
        scope.values.size +
          scope.instances.size +
          scope.apps.size +
          scope.decisions.size +
          scope.shadowed.size,
        statement.line,
      );
      const child = empty();
      const local = scopeCopy(scope);
      const conditional = control.conditional;
      const childWalk = { ...walk, result: child };
      let flow: SwiftFlow;
      let certain = true;

      if (statement.body) {
        const branch = this.branch(statement, local, childWalk, previous);
        previous = branch.previous;
        certain = branch.certain;
        flow = branch.flow;
        flow.exits ||= control.alternative(statement, branch.bodyExits);
      } else {
        this.statement(statement, local, childWalk);

        flow = statementFlow(statement, local, child);
      }

      if (certain && !conditional) Object.assign(scope, local);

      if (control.flow.possibleExit || conditional) delete child.skipped;
      charge(walk.result, child.cost, statement.line);
      merge(walk.result, child, conditional);

      if (control.observe(flow)) break;
    }

    return control.finish();
  }
}
