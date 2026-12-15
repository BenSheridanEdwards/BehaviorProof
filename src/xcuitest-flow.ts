import { swiftCondition } from "./xcuitest-conditions.js";
import { swiftCalls, type SwiftScope } from "./xcuitest-phrases.js";
import type { SwiftStatement } from "./xcuitest-scan.js";

export type SwiftFlow = {
  exits: boolean;
  possibleExit: boolean;
  possibleTail: boolean;
};

export function swiftBranch(
  statement: SwiftStatement,
  scope: SwiftScope,
  previous: boolean | undefined,
) {
  const first = statement.tokens[0]?.text;
  const decision = branchValue(statement, scope, previous);
  const loop = ["for", "while", "repeat", "do"].includes(first ?? "");
  const text = statement.tokens.map(({ text }) => text).join("");
  const emptyLoop = first === "for" && /in\[\]$/.test(text);

  return {
    read: decision !== false && !emptyLoop,
    certain: decision === true || (loop && first !== "while"),
    previous:
      first === "guard"
        ? previous
        : first === "else" && previous === true
          ? true
          : decision,
    control: [
      "if",
      "else",
      "guard",
      "switch",
      "for",
      "while",
      "repeat",
      "do",
      "catch",
      "case",
      "default",
    ].includes(first ?? ""),
    header: loop || first === "switch",
    exitsMethod: ["if", "else", "guard", "do"].includes(first ?? ""),
  };
}

// Only the assertion that repeats an undecided exit condition is setup noise.
export function repeatedSwiftGuard(
  statement: SwiftStatement,
): Set<SwiftStatement> {
  const body = statement.body ?? [];

  if (
    statement.tokens[0]?.text !== "if" ||
    !["return", "throw"].includes(body.at(-1)?.tokens[0]?.text ?? "")
  )
    return new Set();

  const condition = statement.tokens
    .slice(1)
    .map(({ text }) => text)
    .join("");

  return new Set(
    body.filter((item) => {
      const call = swiftCalls(item.tokens)[0];

      return (
        ["XCTAssertTrue", "XCTAssert"].includes(call?.name ?? "") &&
        call?.args[0]?.map(({ text }) => text).join("") === condition
      );
    }),
  );
}

function branchValue(
  statement: SwiftStatement,
  scope: SwiftScope,
  previous: boolean | undefined,
): boolean | undefined {
  const first = statement.tokens[0]?.text;
  let decision: boolean | undefined;

  if (["if", "while"].includes(first ?? ""))
    decision = swiftCondition(statement.tokens.slice(1), scope);

  if (first === "guard") {
    const at = statement.tokens.findIndex(({ text }) => text === "else");
    const condition = swiftCondition(statement.tokens.slice(1, at), scope);
    decision = condition === undefined ? undefined : !condition;
  }

  if (first === "else") {
    if (previous === true) decision = false;
    else if (previous === false)
      decision =
        statement.tokens[1]?.text === "if"
          ? swiftCondition(statement.tokens.slice(2), scope)
          : true;
  }

  return decision;
}

export class SwiftControl {
  readonly flow: SwiftFlow = {
    exits: false,
    possibleExit: false,
    possibleTail: false,
  };
  private compileDepth = 0;
  private ifExits = true;
  private caseExits = true;
  private hasCases = false;
  private deadDirective: number | undefined;

  get conditional(): boolean {
    return this.flow.possibleTail || this.compileDepth > 0;
  }

  enter(statement: SwiftStatement): boolean {
    const first = statement.tokens[0]?.text;

    if (first === "#") {
      const directive = statement.tokens[1]?.text;

      if (
        this.deadDirective === this.compileDepth &&
        ["else", "elseif", "endif"].includes(directive ?? "")
      )
        this.deadDirective = undefined;

      if (directive === "if") this.compileDepth += 1;

      if (directive === "endif") this.compileDepth -= 1;

      return false;
    }

    return (
      this.deadDirective === undefined &&
      first !== "@" &&
      !statement.tokens.some(({ text }) => ["func", "class"].includes(text))
    );
  }

  alternative(statement: SwiftStatement, bodyExits: boolean): boolean {
    const first = statement.tokens[0]?.text;

    if (first === "if") this.ifExits = bodyExits;

    if (first === "else") {
      this.ifExits &&= bodyExits;

      return statement.tokens[1]?.text !== "if" && this.ifExits;
    }

    if (["case", "default"].includes(first ?? "")) {
      this.hasCases = true;
      this.caseExits &&= bodyExits;
    }

    return false;
  }

  finish(): SwiftFlow {
    return {
      ...this.flow,
      exits: this.flow.exits || (this.hasCases && this.caseExits),
    };
  }

  observe(body: SwiftFlow): boolean {
    this.flow.possibleExit ||= body.possibleExit;
    this.flow.possibleTail ||= body.possibleTail;

    if (!body.exits) return false;

    if (this.compileDepth) {
      this.flow.possibleExit = true;
      this.deadDirective = this.compileDepth;

      return false;
    }

    this.flow.exits = true;

    return true;
  }
}
