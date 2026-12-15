import { canonical, unittestNames } from "./unittest-helpers.js";
import { stableTestId } from "./extract.js";
import { PythonBranches } from "./unittest-conditions.js";
import { calls, literal, displayName } from "./unittest-phrases.js";
import { PythonProblem, splitTokens, stringValue, } from "./unittest-scan.js";
function colon(tokens) {
    let depth = 0;
    return tokens.findIndex((token) => {
        if (["(", "[", "{"].includes(token))
            depth += 1;
        if ([")", "]", "}"].includes(token))
            depth -= 1;
        return token === ":" && depth === 0;
    });
}
function declaration(header) {
    const tokens = header.tokens[0] === "async" ? header.tokens.slice(1) : header.tokens;
    const kind = tokens[0];
    if (kind !== "class" && kind !== "def")
        return undefined;
    const boundary = colon(tokens);
    const name = tokens[1] ?? "";
    if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ||
        boundary < 0 ||
        (kind === "def" && tokens[2] !== "("))
        throw new PythonProblem(header.line, "unreadable declaration");
    const inline = tokens.slice(boundary + 1);
    const own = inline.length
        ? [{ ...header, tokens: inline, indent: header.indent + 1 }]
        : [];
    return { name, kind, header, body: [...own], own, decorators: [] };
}
function baseNames(block) {
    const tokens = block.header.tokens;
    const boundary = colon(tokens);
    return tokens[2] === "("
        ? splitTokens(tokens.slice(3, boundary - 1)).map((base) => base.join(""))
        : [];
}
function mergeBases(owner, orders) {
    const result = [owner];
    while (orders.some((order) => order.length)) {
        const next = orders
            .map((order) => order[0])
            .find((candidate) => candidate &&
            orders.every((order) => !order.slice(1).includes(candidate)));
        if (!next)
            throw new PythonProblem(owner.header.line, "base class order cannot be resolved");
        result.push(next);
        for (const order of orders)
            if (order[0] === next)
                order.shift();
    }
    return result;
}
function assignedAttributes(owner) {
    const indent = owner.own.reduce((minimum, statement) => Math.min(minimum, statement.indent), Number.POSITIVE_INFINITY);
    return new Map(owner.own
        .filter((statement) => statement.indent === indent && statement.tokens[1] === "=")
        .map((statement) => [statement.tokens[0], statement.line]));
}
// Build ownership and name indexes once. Walking a test never scans the file.
export class PythonBlocks {
    statements;
    all = [];
    owners = new Map();
    members = new Map();
    bases = new Map();
    methodMaps = new Map();
    lifecycleBlocks = new Map();
    orders = new Map();
    testClasses = new Set();
    budget = 65_536;
    selections = new Map();
    constructor(statements) {
        this.statements = statements;
        const stack = [];
        const finish = (end) => {
            const entry = stack.pop();
            entry.block.body = entry.block.body.concat(statements.slice(entry.start + 1, end));
        };
        statements.forEach((statement, index) => {
            while (stack.length &&
                stack.at(-1).block.header.indent >= statement.indent)
                finish(index);
            const parent = stack.at(-1)?.block;
            if (parent) {
                this.owners.set(statement, parent);
                parent.own.push(statement);
            }
            const block = declaration(statement);
            if (!block)
                return;
            if (parent)
                block.parent = parent;
            for (let at = index - 1; at >= 0; at -= 1) {
                const item = statements[at];
                if (item.indent !== statement.indent || item.tokens[0] !== "@")
                    break;
                block.decorators.unshift(item);
            }
            this.all.push(block);
            const members = this.members.get(parent) ?? new Map();
            members.set(block.name, block);
            this.members.set(parent, members);
            stack.push({ block, start: index });
        });
        while (stack.length)
            finish(statements.length);
        this.selectDeclarations();
        for (const block of this.all)
            this.bases.set(block, baseNames(block).flatMap((name) => {
                const base = this.members.get(block.parent)?.get(name);
                return base?.kind === "class" ? [base] : [];
            }));
        for (const block of this.all)
            if (this.isTestClass(block))
                this.testClasses.add(block);
    }
    selectDeclarations() {
        const branches = new Map();
        const declarations = new Map(this.all.map((block) => [block.header, block]));
        for (const statement of this.statements) {
            const owner = this.owners.get(statement);
            let reader = branches.get(owner);
            if (!reader) {
                reader = new PythonBranches({ drivers: new Set(), values: new Map() });
                branches.set(owner, reader);
            }
            const tokens = statement.tokens.join("");
            const input = /^if__name__==["']__main__["']:/.test(tokens)
                ? { ...statement, tokens: ["if", "False", ":"] }
                : statement;
            const branch = reader.enter(input);
            const block = declarations.get(statement);
            if (block)
                this.selections.set(block, branch.state);
        }
    }
    ancestors(block) {
        const pending = [block];
        const found = new Set();
        while (pending.length) {
            const next = pending.pop();
            if (found.has(next))
                continue;
            this.budget -= 1;
            if (this.budget < 0)
                throw new PythonProblem(block.header.line, "class inheritance exceeds the per-file read bound");
            found.add(next);
            pending.push(...(this.bases.get(next) ?? []));
        }
        return [...found];
    }
    nameMaps = new Map();
    namesFor(block) {
        const cached = this.nameMaps.get(block.parent);
        if (cached)
            return cached;
        const scopes = new Set([undefined]);
        let owner = block.parent;
        while (owner) {
            if (owner.kind !== "class")
                scopes.add(owner);
            owner = owner.parent;
        }
        const names = unittestNames(this.statements.filter((statement) => scopes.has(this.owners.get(statement))));
        this.nameMaps.set(block.parent, names);
        return names;
    }
    asyncSkip(method, block) {
        if (method.header.tokens[0] !== "async" || this.hasAsyncBase(block))
            return undefined;
        return "async without a known IsolatedAsyncioTestCase base";
    }
    hasAsyncBase(block) {
        return this.ancestors(block).some((item) => baseNames(item).some((name) => [
            "IsolatedAsyncioTestCase",
            "unittest.IsolatedAsyncioTestCase",
        ].includes(canonical(name, this.namesFor(item)))));
    }
    isTestClass(block) {
        return (block.kind === "class" &&
            this.ancestors(block).some((item) => baseNames(item).some((name) => /^(?:\w+\.)*\w*TestCase$/.test(name))));
    }
    lineage(block) {
        const cached = this.orders.get(block);
        if (cached)
            return cached;
        const pending = this.ancestors(block);
        while (!this.orders.has(block)) {
            const before = this.orders.size;
            for (const owner of pending) {
                if (this.orders.has(owner))
                    continue;
                const bases = this.bases.get(owner) ?? [];
                if (bases.some((base) => !this.orders.has(base)))
                    continue;
                this.orders.set(owner, mergeBases(owner, [
                    ...bases.map((base) => [...this.orders.get(base)]),
                    [...bases],
                ]));
            }
            if (this.orders.size === before)
                throw new PythonProblem(block.header.line, "cyclic base classes");
        }
        return this.orders.get(block);
    }
    methodMap(owner) {
        const cached = this.methodMaps.get(owner);
        if (cached)
            return cached;
        const methods = new Map();
        const seen = new Set();
        for (const base of this.lineage(owner)) {
            const attributes = assignedAttributes(base);
            for (const method of this.members.get(base)?.values() ?? []) {
                if (method.kind === "def" &&
                    this.selections.get(method) === true &&
                    !method.decorators.some((item) => item.tokens.includes("property")) &&
                    !seen.has(method.name) &&
                    (attributes.get(method.name) ?? 0) < method.header.line)
                    methods.set(method.name, method);
                seen.add(method.name);
            }
            for (const name of attributes.keys())
                seen.add(name);
        }
        this.methodMaps.set(owner, methods);
        return methods;
    }
    methods(owner) {
        return [...this.methodMap(owner).values()];
    }
    lifecycle(owner) {
        const cached = this.lifecycleBlocks.get(owner);
        if (cached)
            return cached;
        const hooks = this.lineage(owner).flatMap((base) => [...(this.members.get(base)?.values() ?? [])].filter((item) => item.kind === "def" &&
            /^(?:setUp|tearDown|asyncSetUp|asyncTearDown)/.test(item.name)));
        this.lifecycleBlocks.set(owner, hooks);
        return hooks;
    }
    unresolved(owner, reached) {
        if (reached.has(owner))
            return false;
        if ((this.bases.get(owner) ?? []).some((base) => this.ancestors(base).includes(owner)))
            return true;
        return this.ancestors(owner).some((base) => baseNames(base).some((name) => name !== "object" && !this.members.get(base.parent)?.has(name)));
    }
    declarationCounts() {
        const groups = new Map();
        for (const block of this.all) {
            const names = groups.get(block.parent) ?? new Map();
            const entries = names.get(block.name) ?? [];
            entries.push(block);
            names.set(block.name, entries);
            groups.set(block.parent, names);
        }
        return new Map([...groups.values()].flatMap((names) => [...names.values()].flatMap((entries) => entries.map((block) => [block, entries.length]))));
    }
    deleted(block) {
        return this.statements.some((statement) => statement.indent === 0 &&
            statement.line > block.header.line &&
            statement.tokens[0] === "del" &&
            statement.tokens.includes(block.name));
    }
    classScope(owner, path) {
        const names = new Set(this.lineage(owner).flatMap((base) => [...(this.members.get(base)?.values() ?? [])].flatMap((block) => block.kind === "def" &&
            block.name.startsWith("test") &&
            this.selections.get(block) !== false
            ? [block.name]
            : [])));
        return {
            kind: "class",
            name: displayName(owner.name),
            testIds: [...names].map((name) => stableTestId(path, [owner.name], name)),
        };
    }
    noteBases(owner, path, unparsed) {
        const missing = this.ancestors(owner).flatMap((base) => baseNames(base).filter((name) => name !== "object" &&
            !/^(?:unittest\.)?(?:TestCase|IsolatedAsyncioTestCase)$/.test(canonical(name, this.namesFor(base))) &&
            !this.members.get(base.parent)?.has(name)));
        if (missing.length)
            unparsed.push({
                path,
                line: owner.header.line,
                reason: `class ${displayName(owner.name)} has unresolved base ${displayName([...new Set(missing)].join(", "))}; inherited tests cannot be read`,
                scope: this.classScope(owner, path),
            });
    }
    noteMethods(owner, path, unparsed) {
        for (const method of this.members.get(owner)?.values() ?? [])
            if (method.kind === "def" &&
                method.name.startsWith("test") &&
                this.selections.get(method) === undefined)
                unparsed.push({
                    path,
                    line: method.header.line,
                    reason: `test ${displayName(owner.name)}.${displayName(method.name)} is declared under undecided control flow, so it cannot be read`,
                    scope: {
                        kind: "tests",
                        testIds: [stableTestId(path, [owner.name], method.name)],
                    },
                });
    }
    testMethods(owner, path, resolved, context) {
        this.noteMethods(owner, path, context.unparsed);
        const methods = resolved
            ? this.methods(owner)
            : [...(this.members.get(owner)?.values() ?? [])];
        const tests = [];
        for (const block of methods.filter((item) => item.kind === "def" && item.name.startsWith("test"))) {
            const duplicate = (context.counts.get(block) ?? 0) > 1;
            if (!resolved || duplicate)
                context.unparsed.push({
                    path,
                    line: block.header.line,
                    scope: !resolved
                        ? {
                            kind: "class",
                            name: displayName(owner.name),
                            testIds: [stableTestId(path, [owner.name], block.name)],
                        }
                        : {
                            kind: "tests",
                            testIds: [stableTestId(path, [owner.name], block.name)],
                        },
                    reason: !resolved
                        ? `class ${displayName(owner.name)} cannot be resolved to TestCase within this file`
                        : "another method has the same class and name, so their test IDs would collide",
                });
            else {
                tests.push({ owner, block });
                if (tests.length + context.current > context.maxItems &&
                    block.parent !== owner)
                    throw new PythonProblem(owner.header.line, `inherited tests exceed the per-file item read bound (${context.maxItems})`);
            }
        }
        return tests;
    }
    tests(path, unparsed, maxItems) {
        const loader = this.members.get(undefined)?.get("load_tests");
        if (loader)
            unparsed.push({
                path,
                line: loader.header.line,
                reason: "module defines load_tests, so loader changes cannot be read",
                scope: { kind: "file" },
            });
        const reached = new Set([...this.testClasses].flatMap((owner) => this.ancestors(owner)));
        const tests = [];
        const counts = this.declarationCounts();
        for (const owner of this.all.filter((block) => block.kind === "class")) {
            if (owner.parent || this.deleted(owner))
                continue;
            const selected = this.selections.get(owner);
            if (selected === false)
                continue;
            if (selected === undefined) {
                unparsed.push({
                    path,
                    line: owner.header.line,
                    reason: `class ${displayName(owner.name)} is declared under undecided control flow, so its tests cannot be read`,
                    scope: this.classScope(owner, path),
                });
                continue;
            }
            const resolved = this.testClasses.has(owner);
            if (resolved)
                this.noteBases(owner, path, unparsed);
            if (!resolved && !this.unresolved(owner, reached))
                continue;
            tests.push(...this.testMethods(owner, path, resolved, {
                counts,
                unparsed,
                maxItems,
                current: tests.length,
            }));
        }
        return tests;
    }
}
function mayBeCallable(tokens) {
    if (!tokens.length ||
        literal(tokens) !== undefined ||
        (["+", "-"].includes(tokens[0]) && literal(tokens.slice(1)) !== undefined))
        return false;
    return !["[", "{", "("].includes(tokens[0]);
}
export function runtimeTestName(statement, index) {
    const tokens = statement.tokens;
    const owner = index.owners.get(statement);
    const inClass = owner && index.testClasses.has(owner);
    const explicit = index.members.get(undefined)?.get(tokens[0]);
    const at = inClass
        ? 0
        : explicit && index.testClasses.has(explicit) && tokens[1] === "."
            ? 2
            : -1;
    if (at >= 0 &&
        tokens[at]?.startsWith("test") &&
        tokens[at + 1] === "=" &&
        mayBeCallable(tokens.slice(at + 2)))
        return true;
    return calls(tokens).some((call) => {
        if (call.name !== "setattr")
            return Boolean(inClass &&
                ["exec", "locals"].includes(call.name) &&
                tokens.some((token) => token.includes("test")));
        const target = index.members
            .get(undefined)
            ?.get(call.args[0]?.join("") ?? "");
        if (!target || !index.testClasses.has(target))
            return false;
        const name = stringValue(call.args[1]?.[0]);
        return ((name === undefined || name.startsWith("test")) &&
            mayBeCallable(call.args[2] ?? []));
    });
}
