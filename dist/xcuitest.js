import { createHash } from "node:crypto";
import { MAX_SOURCE, MAX_TEXT } from "./artifact.js";
import { swiftSymbols } from "./xcuitest-helpers.js";
import { stableTestId, titleDeduction } from "./extract.js";
import { SwiftBlocks, } from "./xcuitest-blocks.js";
import { SwiftInspector, SWIFT_FILE_BOUND_REASON, } from "./xcuitest-inspect.js";
import { swiftWords } from "./xcuitest-phrases.js";
import { SwiftProblem, scanSwift, swiftStatements, } from "./xcuitest-scan.js";
import { swiftSupportUnits } from "./xcuitest-support.js";
const SOURCE_LINE_LIMIT = 80;
const boundedText = (value) => value.length > MAX_TEXT ? value.slice(0, MAX_TEXT - 1) + "…" : value;
function signatureTree(statement) {
    return {
        tokens: statement.tokens.map(({ text }) => text),
        body: (statement.body ?? []).map(signatureTree),
    };
}
function signature(statement) {
    return JSON.stringify(signatureTree(statement));
}
function grade(title, result) {
    const orientation = [];
    const readability = [];
    const badTitle = titleDeduction(title);
    if (badTitle)
        readability.push(badTitle);
    if (!result.interactions.size)
        orientation.push({
            points: 30,
            reason: "no user or product action could be read",
            principle: "P2",
        });
    if (!result.assertions.size && !result.unreadOutcome)
        orientation.push({
            points: 35,
            reason: "does not assert an observable outcome",
            principle: "P3",
        });
    if (!result.assertions.size || result.unreadOutcome)
        readability.push({
            points: 30,
            reason: !result.unreadOutcome
                ? "asserts nothing, so no outcome can be read from the test"
                : result.assertions.size
                    ? "some outcomes could not be read"
                    : "no outcome could be read",
            principle: "P7",
        });
    const score = (deductions) => ({
        score: Math.max(0, 100 - deductions.reduce((sum, item) => sum + item.points, 0)),
        deductions,
    });
    return { orientation: score(orientation), readability: score(readability) };
}
function sourceBlock(lines, method) {
    const first = method.attributes[0]?.line ?? method.statement.line;
    const end = method.statement.end;
    const source = lines.slice(first - 1, end);
    const indent = lines[first - 1]?.search(/\S|$/) ?? 0;
    const text = source.map((line) => line.slice(Math.min(indent, line.search(/\S|$/))));
    const block = text.length <= SOURCE_LINE_LIMIT
        ? text.join("\n")
        : [
            ...text.slice(0, SOURCE_LINE_LIMIT),
            `// … ${text.length - SOURCE_LINE_LIMIT} more lines`,
        ].join("\n");
    return block.slice(0, MAX_SOURCE);
}
function titleFor(lines, method) {
    let line = (method.attributes[0]?.line ?? method.statement.line) - 2;
    const docs = [];
    while (line >= 0 && /^\s*\/\/\//.test(lines[line])) {
        docs.unshift(lines[line].replace(/^\s*\/\/\/\s?/, "").trim());
        line -= 1;
    }
    return (docs[0]?.replace(/[.!?;:]+$/, "") ||
        swiftWords(method.name.replace(/^test/, "")) ||
        method.name);
}
function factAt(path, lines, method, context) {
    const result = context.inspector.read(method, context.owner);
    for (const [line, reason] of result.notes)
        context.unparsed.push({
            path,
            line,
            reason,
            scope: {
                kind: "tests",
                testIds: [stableTestId(path, [context.owner.name], method.name)],
            },
        });
    const title = boundedText(titleFor(lines, method));
    const suite = swiftWords(context.owner.name.replace(/(?:UITests?|Tests?)$/, "")) ||
        context.owner.name;
    const steps = [...result.steps.keys()].map(boundedText);
    const assertions = [...result.assertions.keys()].map(boundedText);
    const stepCounts = [...result.steps.values()];
    const assertionCounts = [...result.assertions.values()];
    const hashInput = [
        signature(method.statement),
        ...method.attributes.map(signature),
        result.skipped ?? "",
        ...context.index
            .lineage(context.owner)
            .flatMap((base) => base.fields.map(signature)),
        ...context.index
            .lifecycle(context.owner)
            .map((hook) => signature(hook.statement)),
        ...[...result.reached].map((helper) => signature(helper.statement)),
    ];
    return {
        id: stableTestId(path, [context.owner.name], method.name),
        path,
        testClass: boundedText(context.owner.name),
        line: method.statement.line,
        title,
        suite: [boundedText(suite.charAt(0).toUpperCase() + suite.slice(1))],
        steps,
        assertions,
        expectations: [...result.expectations].map(boundedText),
        interactions: [...result.interactions].map(boundedText),
        semanticLocators: [...result.semanticLocators].map(boundedText),
        ...grade(title, result),
        source: sourceBlock(lines, method),
        sourceHash: createHash("sha256").update(hashInput.join("\0")).digest("hex"),
        ...(result.setup.size ? { setup: [...result.setup].map(boundedText) } : {}),
        ...(Object.keys(result.stepHelpers).length
            ? {
                stepHelpers: Object.fromEntries(Object.entries(result.stepHelpers).map(([step, helper]) => [
                    boundedText(step),
                    boundedText(helper),
                ])),
            }
            : {}),
        ...(stepCounts.some((count) => count > 1) ? { stepCounts } : {}),
        ...(assertionCounts.some((count) => count > 1) ? { assertionCounts } : {}),
        ...(result.skipped ? { skipped: boundedText(result.skipped) } : {}),
    };
}
function collectTest(method, context, result) {
    const { path, lines, testClass, maxItems } = context;
    try {
        if (!testClass)
            throw new SwiftProblem(method.statement.line, `test class base cannot be resolved to XCTestCase in this file: ${context.index.unresolvedBases(context.owner).join(", ")}`);
        const fact = factAt(path, lines, method, {
            ...context,
            unparsed: result.unparsed,
        });
        const count = Math.max(fact.steps.length, fact.assertions.length, fact.expectations.length, fact.setup?.length ?? 0, fact.semanticLocators.length);
        if (count > maxItems)
            result.unparsed.push({
                path,
                line: method.statement.line,
                reason: `test ${context.owner.name}.${method.name} exceeds the per-test item read bound (${maxItems}), so its outcomes cannot be read`,
                scope: {
                    kind: "tests",
                    testIds: [stableTestId(path, [context.owner.name], method.name)],
                },
            });
        else
            result.facts.push(fact);
    }
    catch (error) {
        if (!(error instanceof SwiftProblem))
            throw error;
        if (error.detail === SWIFT_FILE_BOUND_REASON)
            return false;
        result.unparsed.push({
            path,
            line: method.statement.line,
            reason: error.detail,
            scope: {
                kind: "tests",
                testIds: [stableTestId(path, [context.owner.name], method.name)],
            },
        });
    }
    return true;
}
function supportHash(index, statements) {
    const tests = new Set([...index.classes.values()].flatMap((owner) => [...owner.methods.values()].flatMap(({ name, statement }) => name.startsWith("test") ? [statement] : [])));
    const shell = (items) => items.flatMap((statement) => {
        if (tests.has(statement) ||
            statement.tokens.some(({ text }) => text === "import"))
            return [];
        return [
            {
                tokens: statement.tokens.map(({ text }) => text),
                body: shell(statement.body ?? []),
            },
        ];
    });
    return createHash("sha256")
        .update(JSON.stringify(shell(statements)))
        .digest("hex");
}
function classScope(path, owner, index) {
    return {
        kind: "class",
        name: owner.name,
        testIds: [...index.methods(owner).values()].flatMap(({ name }) => name.startsWith("test") ? [stableTestId(path, [owner.name], name)] : []),
    };
}
function boundedUnread(entry) {
    return {
        ...entry,
        reason: boundedText(entry.reason),
        ...(entry.scope?.kind === "class"
            ? { scope: { ...entry.scope, name: boundedText(entry.scope.name) } }
            : {}),
    };
}
function unreadClasses(path, index, unparsed) {
    const conditionalClasses = new Set();
    for (const owner of index.extensions) {
        if (![...owner.methods.values()].some(({ name }) => name.startsWith("test")))
            continue;
        unparsed.push({
            path,
            line: owner.statement.line,
            reason: `tests in extension of ${owner.name} cannot be read because its class is not declared in this file`,
            scope: classScope(path, owner, index),
        });
    }
    for (const owner of index.classes.values()) {
        if (owner.kind !== "class")
            continue;
        if (!index.isTestClass(owner) &&
            ![...index.methods(owner).values()].some(({ name }) => name.startsWith("test")))
            continue;
        if (index.lineage(owner).some(({ conditional }) => conditional)) {
            conditionalClasses.add(owner);
            unparsed.push({
                path,
                line: owner.statement.line,
                reason: `test class ${owner.name} is under a compile condition, so its tests cannot be read`,
                scope: classScope(path, owner, index),
            });
        }
        for (const base of index.unresolvedBases(owner))
            unparsed.push({
                path,
                line: owner.statement.line,
                reason: `inherited tests from unresolved base ${base} cannot be read`,
                scope: classScope(path, owner, index),
            });
    }
    return conditionalClasses;
}
// Reads committed Swift text. It never builds or runs an app or test suite.
export function readXcuitest(path, source, maxItems = Number.POSITIVE_INFINITY, localHelper = () => false) {
    const facts = [];
    const unparsed = [];
    const tooManySteps = [];
    try {
        const normalized = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
        const lines = normalized.split("\n");
        const statements = swiftStatements(scanSwift(normalized));
        const index = new SwiftBlocks(statements);
        const symbols = swiftSymbols(statements);
        const inspector = new SwiftInspector(index, normalized, (name) => !symbols.has(name) && localHelper(name));
        const tests = index.tests(maxItems);
        const conditionalClasses = unreadClasses(path, index, unparsed);
        const remaining = [];
        for (const { owner, method, testClass } of tests) {
            if (conditionalClasses.has(owner))
                continue;
            if (method.conditional) {
                unparsed.push({
                    path,
                    line: method.statement.line,
                    reason: `test method ${owner.name}.${method.name} is under a compile condition, so its outcomes cannot be read`,
                    scope: {
                        kind: "tests",
                        testIds: [stableTestId(path, [owner.name], method.name)],
                    },
                });
                continue;
            }
            if (remaining.length) {
                remaining.push(stableTestId(path, [owner.name], method.name));
                continue;
            }
            const read = collectTest(method, { owner, index, inspector, path, lines, testClass, maxItems }, { facts, unparsed, tooManySteps });
            if (!read)
                remaining.push(stableTestId(path, [owner.name], method.name));
        }
        if (remaining.length)
            unparsed.push({
                path,
                line: 1,
                reason: "remaining tests exceed the per-file read bound",
                scope: { kind: "tests", testIds: remaining },
            });
        const sharedHash = supportHash(index, statements);
        return {
            parses: true,
            supportHash: sharedHash,
            supportUnits: swiftSupportUnits({
                path,
                index,
                statements,
                facts,
                unparsed,
                hash: sharedHash,
            }),
            facts,
            unparsed: [
                ...new Map(unparsed.map((entry) => [
                    JSON.stringify(entry),
                    boundedUnread(entry),
                ])).values(),
            ],
            tooManySteps,
        };
    }
    catch (error) {
        const problem = error instanceof SwiftProblem
            ? error
            : new SwiftProblem(1, "reader could not complete this file within its bounds");
        return {
            parses: false,
            facts: [],
            unparsed: [
                {
                    path,
                    line: problem.line,
                    reason: boundedText(`Swift file cannot be read (${problem.detail}), so its tests cannot be read`),
                    scope: { kind: "file" },
                },
            ],
            tooManySteps: [],
        };
    }
}
