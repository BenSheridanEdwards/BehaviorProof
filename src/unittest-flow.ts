import type { Block } from "./unittest-blocks.js";
import type { Inspection } from "./unittest-inspect.js";
import { branchBody } from "./unittest-conditions.js";
import { calls, type Scope } from "./unittest-phrases.js";
import { splitTokens, type PythonStatement } from "./unittest-scan.js";

function exits(tokens: string[]): boolean {
  return (
    tokens[0] === "return" ||
    calls(tokens).some(
      (call) =>
        call.name === "self.skipTest" ||
        (tokens[0] === "raise" &&
          ["SkipTest", "unittest.SkipTest"].includes(call.name)),
    )
  );
}

// Only the assertion that repeats the exit condition describes the guard.
function repeatedGuard(
  statements: PythonStatement[],
  at: number,
): Set<PythonStatement> {
  const statement = statements[at]!;

  if (statement.tokens[0] !== "if") return new Set();
  const inline = branchBody(statement.tokens) ?? [];
  let end = at + 1;

  while (end < statements.length && statements[end]!.indent > statement.indent)
    end += 1;

  const body = inline.length
    ? splitTokens(inline, ";").map((tokens) => ({ ...statement, tokens }))
    : statements.slice(at + 1, end);

  if (!body.length || !exits(body.at(-1)!.tokens)) return new Set();

  const check = statement.tokens
    .slice(1, statement.tokens.length - inline.length - 1)
    .join("");

  return new Set(
    body.filter((item) => {
      const call = calls(item.tokens)[0];

      return (
        call?.name === "self.assertTrue" && call.args[0]?.join("") === check
      );
    }),
  );
}

function mainPathGuard(statements: PythonStatement[], at: number): boolean {
  const statement = statements[at]!;

  if (statement.tokens[0] !== "if") return false;
  const inline = branchBody(statement.tokens) ?? [];
  let end = at + 1;

  while (end < statements.length && statements[end]!.indent > statement.indent)
    end += 1;

  const body = inline.length
    ? splitTokens(inline, ";").map((tokens) => ({ ...statement, tokens }))
    : statements.slice(at + 1, end);

  const last = body.at(-1);

  if (!last || !exits(last.tokens)) return false;

  if (
    calls(last.tokens).some((call) => /(?:skipTest|SkipTest)$/.test(call.name))
  )
    return true;

  if (last.tokens.length !== 1) return false;
  const repeated = repeatedGuard(statements, at);

  return (
    body.length > 1 &&
    body
      .slice(0, -1)
      .every(
        (item) =>
          repeated.has(item) ||
          calls(item.tokens).some(
            (call) =>
              call.name === "self.assertTrue" &&
              call.args[0]?.join("") ===
                statement.tokens
                  .slice(1, statement.tokens.length - inline.length - 1)
                  .join(""),
          ),
      )
  );
}

type ExitContext = {
  statement: PythonStatement;
  header?: PythonStatement | undefined;
  scope: Scope;
  conditional: boolean;
};

export class PythonFlow {
  private returnTail = false;
  private readonly loopTails: number[] = [];
  get possibleTail(): boolean {
    return this.returnTail || this.loopTails.length > 0;
  }
  finished = false;
  private possibleExit = false;
  private deadIndent: number | undefined;
  private readonly repeated: Set<PythonStatement>;
  private readonly guards: PythonStatement[] = [];
  private readonly mainGuards: Set<PythonStatement>;
  constructor(block: Block) {
    this.mainGuards = new Set(
      block.own.filter((_, at) => mainPathGuard(block.own, at)),
    );
    this.repeated = new Set(
      block.own.flatMap((_, at) => [...repeatedGuard(block.own, at)]),
    );
  }

  enter(statement: PythonStatement): boolean {
    while (this.loopTails.length && statement.indent <= this.loopTails.at(-1)!)
      this.loopTails.pop();

    if (this.deadIndent !== undefined && statement.indent > this.deadIndent)
      return false;
    this.deadIndent = undefined;

    while (this.guards.length && this.guards.at(-1)!.indent >= statement.indent)
      this.guards.pop();

    if (branchBody(statement.tokens) !== undefined) this.guards.push(statement);

    return true;
  }

  observe(result: Inspection): void {
    if (this.possibleExit) delete result.skipped;
  }

  repeats(tokens: string[], statement: PythonStatement): boolean {
    return (
      this.repeated.has(statement) || this.repeatsInline(tokens, statement)
    );
  }

  private repeatsInline(tokens: string[], statement: PythonStatement): boolean {
    if (statement.tokens[0] !== "if") return false;
    const body = branchBody(statement.tokens) ?? [];
    const parts = splitTokens(body, ";");

    if (!parts.length || !exits(parts.at(-1)!)) return false;
    const call = calls(tokens)[0];

    return (
      call?.name === "self.assertTrue" &&
      call.args[0]?.join("") ===
        statement.tokens
          .slice(1, statement.tokens.length - body.length - 1)
          .join("")
    );
  }

  exit(tokens: string[], context: ExitContext, result: Inspection): boolean {
    const loopExit = ["continue", "break"].includes(tokens[0]!);

    if (!loopExit && !exits(tokens)) return false;
    const { statement, header, conditional } = context;

    const skip = calls(tokens).find(
      (call) =>
        call.name === "self.skipTest" ||
        ["SkipTest", "unittest.SkipTest"].includes(call.name),
    );

    if (skip && !conditional && !this.possibleExit)
      result.skipped = `calls ${skip.name}() in its body`;

    const loop = [...this.guards]
      .reverse()
      .find((guard) => ["for", "while"].includes(guard.tokens[0]!));

    if (!conditional && !loop) {
      this.finished = true;

      return true;
    }

    this.possibleExit = true;

    if (loopExit && loop) this.loopTails.push(loop.indent);
    else if (!header || !this.mainGuards.has(header) || loop)
      this.returnTail = true;
    this.deadIndent = header?.indent ?? statement.indent;

    return true;
  }
}
