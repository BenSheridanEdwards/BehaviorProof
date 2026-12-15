import { SwiftProblem, matching, splitSwift, } from "./xcuitest-scan.js";
function methodSignature(method) {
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
function argumentLabel(arg) {
    return arg[1]?.text === ":" ? arg[0]?.text : undefined;
}
function matchingPositions(param, args, at) {
    const label = param[0]?.text === "_" ? undefined : param[0]?.text;
    const variadic = param
        .map(({ text }) => text)
        .join("")
        .includes("...");
    const optional = variadic || param.some(({ text }) => text === "=");
    const result = optional ? [at] : [];
    const arg = args[at];
    if (!arg || argumentLabel(arg) !== label)
        return result;
    result.push(at + 1);
    if (variadic) {
        for (let end = at + 1; end < args.length && argumentLabel(args[end]) === undefined; end += 1)
            result.push(end + 1);
    }
    return result;
}
function matchesCall(method, call) {
    let positions = new Set([0]);
    for (const param of method.params) {
        positions = new Set([...positions].flatMap((at) => matchingPositions(param, call.args, at)));
    }
    return positions.has(call.args.length);
}
function declarationAt(tokens) {
    const functionAt = tokens.findIndex(({ text }) => text === "func");
    return functionAt >= 0
        ? functionAt
        : tokens.findIndex(({ text }, at) => ["class", "struct", "enum", "extension"].includes(text) &&
            !["var", "let"].includes(tokens[at + 1]?.text ?? ""));
}
export class SwiftBlocks {
    classes = new Map();
    functions = new Map();
    chains = new Map();
    methodMaps = new Map();
    extensions = [];
    pendingExtensions = [];
    constructor(statements) {
        this.collect(statements);
        for (const { statement, conditional } of this.pendingExtensions) {
            const at = statement.tokens.findIndex(({ text }) => text === "extension");
            const name = statement.tokens
                .slice(at + 1)
                .map(({ text }) => text)
                .join("")
                .split(":")[0];
            const owner = this.classes.get(name);
            if (owner)
                this.collect(statement.body, owner, name, conditional);
            else {
                const extension = {
                    name,
                    kind: "extension",
                    bases: [],
                    methods: new Map(),
                    fields: [],
                    statement,
                    conditional,
                };
                this.collect(statement.body, extension, name, conditional);
                this.extensions.push(extension);
            }
        }
    }
    collect(statements, owner, namespace = "", conditional = false) {
        let attributes = [];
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
            }
            else if (tokens[0]?.text === "@")
                attributes.push(statement);
            else {
                owner?.fields.push(statement);
                attributes = [];
            }
        }
    }
    addBlock(statement, attributes, context) {
        const kind = statement.tokens[context.at]?.text;
        if (kind === "extension")
            this.pendingExtensions.push({
                statement,
                conditional: context.conditional,
            });
        else if (kind === "func")
            this.addMethod(statement, attributes, context.owner, context.conditional);
        else
            this.addClass(statement, context.at, context);
    }
    checkBody(statement, name) {
        if (!statement.body && name?.startsWith("test"))
            throw new SwiftProblem(statement.line, "test method body cannot be read");
    }
    directiveDepth(tokens) {
        if (tokens[1]?.text === "if")
            return 1;
        return tokens[1]?.text === "endif" ? -1 : 0;
    }
    addMethod(statement, attributes, owner, conditional = false) {
        const tokens = statement.tokens;
        const at = tokens.findIndex(({ text }) => text === "func");
        const name = tokens[at + 1].text;
        const open = tokens.findIndex((token, position) => position > at && token.text === "(");
        const close = matching(tokens).get(open);
        if (close === undefined)
            throw new SwiftProblem(statement.line, "method parameters cannot be read");
        const method = {
            name,
            statement,
            attributes,
            params: splitSwift(tokens.slice(open + 1, close)),
            conditional,
            ...(owner ? { owner } : {}),
        };
        const modifiers = tokens.slice(0, at).map(({ text }) => text);
        const arrow = tokens.findIndex(({ text }, position) => position > close && text === "->");
        const returns = arrow < 0
            ? "Void"
            : tokens
                .slice(arrow + 1)
                .map(({ text }) => text)
                .join("");
        if (name.startsWith("test") &&
            (method.params.length ||
                !["Void", "()"].includes(returns) ||
                modifiers.some((text) => ["private", "fileprivate", "static", "class"].includes(text))))
            return;
        const methods = owner?.methods ?? this.functions;
        const signature = methodSignature(method);
        if (name.startsWith("test") && methods.has(signature))
            throw new SwiftProblem(statement.line, "tests share the same class and name");
        methods.set(signature, method);
    }
    addClass(statement, at, context) {
        const tokens = statement.tokens;
        const name = [context.namespace, tokens[at + 1].text]
            .filter(Boolean)
            .join(".");
        if (this.classes.has(name))
            throw new SwiftProblem(statement.line, "classes share the same name");
        const colon = tokens.findIndex(({ text }) => text === ":");
        const bases = colon < 0
            ? []
            : splitSwift(tokens.slice(colon + 1))
                .filter((part) => part[0]?.text !== "@")
                .map((part) => part.map(({ text }) => text).join(""));
        const owner = {
            name,
            kind: tokens[at].text,
            bases,
            methods: new Map(),
            fields: [],
            statement,
            conditional: context.conditional,
        };
        this.classes.set(name, owner);
        this.collect(statement.body, owner, name, context.conditional);
    }
    lineage(owner, active = new Set()) {
        const cached = this.chains.get(owner);
        if (cached)
            return cached;
        if (active.size > 128)
            throw new SwiftProblem(owner.statement.line, "class chain exceeds the read bound");
        if (active.has(owner))
            throw new SwiftProblem(owner.statement.line, "cyclic class bases");
        const chain = new Set([owner]);
        const next = new Set([...active, owner]);
        for (const name of owner.bases) {
            const base = this.classes.get(name);
            if (!base)
                continue;
            for (const entry of this.lineage(base, next)) {
                chain.add(entry);
                if (chain.size > 128)
                    throw new SwiftProblem(owner.statement.line, "class chain exceeds the read bound");
            }
        }
        const result = [...chain];
        this.chains.set(owner, result);
        return result;
    }
    isTestClass(owner) {
        return this.lineage(owner).some((entry) => entry.bases.some((base) => /(?:^|\.)XCTestCase$/.test(base)));
    }
    unresolved(owner) {
        return this.unresolvedBases(owner).length > 0;
    }
    methods(owner) {
        const cached = this.methodMaps.get(owner);
        if (cached)
            return cached;
        const methods = new Map();
        for (const base of this.lineage(owner)) {
            for (const [name, method] of base.methods)
                if (!methods.has(name))
                    methods.set(name, method);
        }
        this.methodMaps.set(owner, methods);
        return methods;
    }
    helpers(owner, name) {
        const methods = [...this.methods(owner).values()].filter((method) => method.name === name);
        return methods.length
            ? methods
            : [...this.functions.values()].filter((method) => method.name === name);
    }
    helper(owner, call) {
        const candidates = this.helpers(owner, call.name).filter((method) => matchesCall(method, call));
        return candidates.length === 1 ? candidates[0] : undefined;
    }
    unresolvedBases(owner) {
        return [
            ...new Set(this.lineage(owner).flatMap((entry) => entry.bases.filter((base, at) => {
                const classBase = entry.bases[0] ?? "";
                const resolvedClass = this.classes.get(classBase)?.kind === "class" ||
                    /(?:^|\.)XCTestCase$/.test(classBase);
                const protocol = /^(?:Swift\.)?(?:Sendable|Equatable|Hashable|Codable|Encodable|Decodable|Identifiable|CustomStringConvertible|CustomDebugStringConvertible)$/.test(base);
                return (!this.classes.has(base) &&
                    !/(?:^|\.)XCTestCase$/.test(base) &&
                    !(at > 0 && resolvedClass && protocol));
            }))),
        ];
    }
    tests(maxItems) {
        const tests = [];
        for (const owner of this.classes.values()) {
            if (owner.kind !== "class")
                continue;
            const testClass = this.isTestClass(owner);
            if (!testClass && !this.unresolved(owner))
                continue;
            for (const method of this.methods(owner).values()) {
                if (!method.name.startsWith("test"))
                    continue;
                if (tests.length >= maxItems && method.owner !== owner)
                    throw new SwiftProblem(owner.statement.line, "inherited tests exceed the item cap");
                tests.push({ owner, method, testClass });
            }
        }
        return tests;
    }
    lifecycle(owner) {
        return [...this.methods(owner).values()].filter(({ name }) => /^(?:setUp|tearDown)(?:WithError)?$/.test(name));
    }
}
