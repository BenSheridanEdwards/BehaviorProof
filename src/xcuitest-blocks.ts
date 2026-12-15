import type { SwiftCall } from "./xcuitest-phrases.js";
import {
  SwiftProblem,
  matching,
  splitSwift,
  type SwiftStatement,
  type SwiftToken,
} from "./xcuitest-scan.js";

export type SwiftMethod = {
  name: string;
  statement: SwiftStatement;
  attributes: SwiftStatement[];
  params: SwiftToken[][];
  owner?: SwiftClass;
  conditional: boolean;
};

export type SwiftClass = {
  name: string;
  kind: string;
  bases: string[];
  methods: Map<string, SwiftMethod>;
  fields: SwiftStatement[];
  statement: SwiftStatement;
  conditional: boolean;
};

function methodSignature(method: SwiftMethod): string {
  return JSON.stringify([
    method.name,
    method.params.map((param) => {
      const colon = param.findIndex(({ text }) => text === ":");
      const equals = param.findIndex(({ text }) => text === "=");

      return [
        param[0]?.text,
        param
          .slice(colon + 1, equals < 0 ? undefined : equals)
          .map(({ text }) => text),
      ];
    }),
  ]);
}

function argumentLabel(arg: SwiftToken[]): string | undefined {
  return arg[1]?.text === ":" ? arg[0]?.text : undefined;
}

function matchingPositions(
  param: SwiftToken[],
  args: SwiftToken[][],
  at: number,
): number[] {
  const label = param[0]?.text === "_" ? undefined : param[0]?.text;

  const variadic = param
    .map(({ text }) => text)
    .join("")
    .includes("...");

  const optional = variadic || param.some(({ text }) => text === "=");
  const result = optional ? [at] : [];
  const arg = args[at];

  if (!arg || argumentLabel(arg) !== label) return result;
  result.push(at + 1);

  if (variadic) {
    for (
      let end = at + 1;
      end < args.length && argumentLabel(args[end]!) === undefined;
      end += 1
    )
      result.push(end + 1);
  }

  return result;
}

function matchesCall(method: SwiftMethod, call: SwiftCall): boolean {
  let positions = new Set([0]);

  for (const param of method.params) {
    positions = new Set(
      [...positions].flatMap((at) => matchingPositions(param, call.args, at)),
    );
  }

  return positions.has(call.args.length);
}

function declarationAt(tokens: SwiftToken[]): number {
  const functionAt = tokens.findIndex(({ text }) => text === "func");

  return functionAt >= 0
    ? functionAt
    : tokens.findIndex(
        ({ text }, at) =>
          ["class", "struct", "enum", "extension"].includes(text) &&
          !["var", "let"].includes(tokens[at + 1]?.text ?? ""),
      );
}

export class SwiftBlocks {
  readonly classes = new Map<string, SwiftClass>();
  readonly functions = new Map<string, SwiftMethod>();
  private readonly chains = new Map<SwiftClass, SwiftClass[]>();
  private readonly methodMaps = new Map<SwiftClass, Map<string, SwiftMethod>>();
  readonly extensions: SwiftClass[] = [];
  private readonly pendingExtensions: {
    statement: SwiftStatement;
    conditional: boolean;
  }[] = [];

  constructor(statements: SwiftStatement[]) {
    this.collect(statements);

    for (const { statement, conditional } of this.pendingExtensions) {
      const at = statement.tokens.findIndex(({ text }) => text === "extension");

      const name = statement.tokens
        .slice(at + 1)
        .map(({ text }) => text)
        .join("")
        .split(":")[0]!;

      const owner = this.classes.get(name);

      if (owner) this.collect(statement.body!, owner, name, conditional);
      else {
        const extension: SwiftClass = {
          name,
          kind: "extension",
          bases: [],
          methods: new Map(),
          fields: [],
          statement,
          conditional,
        };

        this.collect(statement.body!, extension, name, conditional);
        this.extensions.push(extension);
      }
    }
  }

  private collect(
    statements: SwiftStatement[],
    owner?: SwiftClass,
    namespace = "",
    conditional = false,
  ): void {
    let attributes: SwiftStatement[] = [];
    let compileDepth = 0;

    for (const statement of statements) {
      const tokens = statement.tokens;

      if (tokens[0]?.text === "#") {
        compileDepth += this.directiveDepth(tokens);
        continue;
      }

      const kindAt = declarationAt(tokens);
      const name = tokens[kindAt + 1]?.text;

      this.checkBody(statement, name);

      if (kindAt >= 0 && name && statement.body) {
        this.addBlock(statement, attributes, {
          at: kindAt,
          conditional: conditional || compileDepth > 0,
          namespace,
          ...(owner ? { owner } : {}),
        });

        attributes = [];
      } else if (tokens[0]?.text === "@") attributes.push(statement);
      else {
        owner?.fields.push(statement);
        attributes = [];
      }
    }
  }

  private addBlock(
    statement: SwiftStatement,
    attributes: SwiftStatement[],
    context: {
      at: number;
      conditional: boolean;
      namespace: string;
      owner?: SwiftClass;
    },
  ): void {
    const kind = statement.tokens[context.at]?.text;

    if (kind === "extension")
      this.pendingExtensions.push({
        statement,
        conditional: context.conditional,
      });
    else if (kind === "func")
      this.addMethod(statement, attributes, context.owner, context.conditional);
    else this.addClass(statement, context.at, context);
  }

  private checkBody(statement: SwiftStatement, name: string | undefined): void {
    if (!statement.body && name?.startsWith("test"))
      throw new SwiftProblem(statement.line, "test method body cannot be read");
  }

  private directiveDepth(tokens: SwiftToken[]): number {
    if (tokens[1]?.text === "if") return 1;

    return tokens[1]?.text === "endif" ? -1 : 0;
  }

  private addMethod(
    statement: SwiftStatement,
    attributes: SwiftStatement[],
    owner?: SwiftClass,
    conditional = false,
  ): void {
    const tokens = statement.tokens;
    const at = tokens.findIndex(({ text }) => text === "func");
    const name = tokens[at + 1]!.text;

    const open = tokens.findIndex(
      (token, position) => position > at && token.text === "(",
    );

    const close = matching(tokens).get(open);

    if (close === undefined)
      throw new SwiftProblem(
        statement.line,
        "method parameters cannot be read",
      );

    const method: SwiftMethod = {
      name,
      statement,
      attributes,
      params: splitSwift(tokens.slice(open + 1, close)),
      conditional,
      ...(owner ? { owner } : {}),
    };

    const modifiers = tokens.slice(0, at).map(({ text }) => text);

    const arrow = tokens.findIndex(
      ({ text }, position) => position > close && text === "->",
    );

    const returns =
      arrow < 0
        ? "Void"
        : tokens
            .slice(arrow + 1)
            .map(({ text }) => text)
            .join("");

    if (
      name.startsWith("test") &&
      (method.params.length ||
        !["Void", "()"].includes(returns) ||
        modifiers.some((text) =>
          ["private", "fileprivate", "static", "class"].includes(text),
        ))
    )
      return;
    const methods = owner?.methods ?? this.functions;

    const signature = methodSignature(method);

    if (name.startsWith("test") && methods.has(signature))
      throw new SwiftProblem(
        statement.line,
        "tests share the same class and name",
      );
    methods.set(signature, method);
  }

  private addClass(
    statement: SwiftStatement,
    at: number,
    context: { conditional: boolean; namespace: string },
  ): void {
    const tokens = statement.tokens;

    const name = [context.namespace, tokens[at + 1]!.text]
      .filter(Boolean)
      .join(".");

    if (this.classes.has(name))
      throw new SwiftProblem(statement.line, "classes share the same name");
    const colon = tokens.findIndex(({ text }) => text === ":");

    const bases =
      colon < 0
        ? []
        : splitSwift(tokens.slice(colon + 1))
            .filter((part) => part[0]?.text !== "@")
            .map((part) => part.map(({ text }) => text).join(""));

    const owner: SwiftClass = {
      name,
      kind: tokens[at]!.text,
      bases,
      methods: new Map(),
      fields: [],
      statement,
      conditional: context.conditional,
    };

    this.classes.set(name, owner);
    this.collect(statement.body!, owner, name, context.conditional);
  }

  lineage(owner: SwiftClass, active = new Set<SwiftClass>()): SwiftClass[] {
    const cached = this.chains.get(owner);

    if (cached) return cached;

    if (active.size > 128)
      throw new SwiftProblem(
        owner.statement.line,
        "class chain exceeds the read bound",
      );

    if (active.has(owner))
      throw new SwiftProblem(owner.statement.line, "cyclic class bases");
    const chain = new Set([owner]);
    const next = new Set([...active, owner]);

    for (const name of owner.bases) {
      const base = this.classes.get(name);

      if (!base) continue;

      for (const entry of this.lineage(base, next)) {
        chain.add(entry);

        if (chain.size > 128)
          throw new SwiftProblem(
            owner.statement.line,
            "class chain exceeds the read bound",
          );
      }
    }

    const result = [...chain];
    this.chains.set(owner, result);

    return result;
  }

  isTestClass(owner: SwiftClass): boolean {
    return this.lineage(owner).some((entry) =>
      entry.bases.some((base) => /(?:^|\.)XCTestCase$/.test(base)),
    );
  }

  unresolved(owner: SwiftClass): boolean {
    return this.unresolvedBases(owner).length > 0;
  }

  methods(owner: SwiftClass): Map<string, SwiftMethod> {
    const cached = this.methodMaps.get(owner);

    if (cached) return cached;
    const methods = new Map<string, SwiftMethod>();

    for (const base of this.lineage(owner)) {
      for (const [name, method] of base.methods)
        if (!methods.has(name)) methods.set(name, method);
    }

    this.methodMaps.set(owner, methods);

    return methods;
  }

  helpers(owner: SwiftClass, name: string): SwiftMethod[] {
    const methods = [...this.methods(owner).values()].filter(
      (method) => method.name === name,
    );

    return methods.length
      ? methods
      : [...this.functions.values()].filter((method) => method.name === name);
  }

  helper(owner: SwiftClass, call: SwiftCall): SwiftMethod | undefined {
    const candidates = this.helpers(owner, call.name).filter((method) =>
      matchesCall(method, call),
    );

    return candidates.length === 1 ? candidates[0] : undefined;
  }

  unresolvedBases(owner: SwiftClass): string[] {
    return [
      ...new Set(
        this.lineage(owner).flatMap((entry) =>
          entry.bases.filter((base, at) => {
            const classBase = entry.bases[0] ?? "";

            const resolvedClass =
              this.classes.get(classBase)?.kind === "class" ||
              /(?:^|\.)XCTestCase$/.test(classBase);

            const protocol =
              /^(?:Swift\.)?(?:Sendable|Equatable|Hashable|Codable|Encodable|Decodable|Identifiable|CustomStringConvertible|CustomDebugStringConvertible)$/.test(
                base,
              );

            return (
              !this.classes.has(base) &&
              !/(?:^|\.)XCTestCase$/.test(base) &&
              !(at > 0 && resolvedClass && protocol)
            );
          }),
        ),
      ),
    ];
  }

  tests(
    maxItems: number,
  ): { owner: SwiftClass; method: SwiftMethod; testClass: boolean }[] {
    const tests: {
      owner: SwiftClass;
      method: SwiftMethod;
      testClass: boolean;
    }[] = [];

    for (const owner of this.classes.values()) {
      if (owner.kind !== "class") continue;
      const testClass = this.isTestClass(owner);

      if (!testClass && !this.unresolved(owner)) continue;

      for (const method of this.methods(owner).values()) {
        if (!method.name.startsWith("test")) continue;

        if (tests.length >= maxItems && method.owner !== owner)
          throw new SwiftProblem(
            owner.statement.line,
            "inherited tests exceed the item cap",
          );
        tests.push({ owner, method, testClass });
      }
    }

    return tests;
  }

  lifecycle(owner: SwiftClass): SwiftMethod[] {
    return [...this.methods(owner).values()].filter(({ name }) =>
      /^(?:setUp|tearDown)(?:WithError)?$/.test(name),
    );
  }
}
