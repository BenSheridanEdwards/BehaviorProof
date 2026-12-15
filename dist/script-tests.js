import { byCodeUnit } from "./english.js";
import { companions, skipDeclaration } from "./script-companions.js";
import { ScriptDepthError } from "./script-functions.js";
import { dataAssertion, guardAssertion, namedCheck, outcomeCheck, failureMessage, } from "./script-assertions.js";
import { bounded, mechanismSentence } from "./script-source.js";
import { exportedFunctions, referencedFunctions } from "./script-functions.js";
import { createHash } from "node:crypto";
import { posix } from "node:path";
import ts from "typescript";
import { EMPTY_SCRIPT_TEST } from "./unread-evidence.js";
import { MAX_TEXT, MAX_ITEMS } from "./artifact.js";
import { inspectScriptBody, } from "./extract.js";
import { firstSyntaxError, parse, stableTestId } from "./extract-source.js";
import { importedModules } from "./script-imports.js";
// Reachable positions avoid exponential backtracking on untrusted globs.
function matchesPattern(path, pattern) {
    const tokens = pattern.split(/(\*\*\/|\*\*|\*)/).filter(Boolean);
    let reachable = new Uint8Array(path.length + 1);
    reachable[0] = 1;
    for (const token of tokens) {
        const next = new Uint8Array(path.length + 1);
        let earlier = false;
        for (let index = 0; index <= path.length; index += 1) {
            if (token === "**/") {
                next[index] =
                    reachable[index] || Number(earlier && path[index - 1] === "/");
                earlier ||= !!reachable[index];
            }
            else if (token === "*" || token === "**") {
                next[index] =
                    reachable[index] ||
                        Number(index > 0 &&
                            !!next[index - 1] &&
                            (token === "**" || path[index - 1] !== "/"));
            }
            else if (reachable[index] && path.startsWith(token, index)) {
                next[index + token.length] = 1;
            }
        }
        reachable = next;
    }
    return !!reachable[path.length];
}
export function isScriptTestPath(path, patterns) {
    return (/\.[cm]?[jt]sx?$/i.test(path) &&
        patterns.some((pattern) => matchesPattern(path, pattern)));
}
export function isScriptSupportPath(path, candidate, patterns, testLike = () => false) {
    const directory = posix.dirname(path);
    // A root script has no folder of its own. Its support comes from globs,
    // test paths and captured evidence only.
    const inTree = directory !== "." && candidate.startsWith(`${directory}/`);
    return inTree || testLike(candidate) || isScriptTestPath(candidate, patterns);
}
function commentText(file, statement) {
    const ranges = ts.getLeadingCommentRanges(file.text, statement.pos) ?? [];
    return ranges.map(({ pos, end }) => ({
        pos,
        end,
        text: file.text
            .slice(pos, end)
            .replace(/^\/\*\*?|\*\/$/g, "")
            .split("\n")
            .map((line) => line.replace(/^[ \t]*(?:\/\/|\*)[ \t]?/, ""))
            .join("\n"),
    }));
}
// A longer sentence explains the script; it does not name a behaviour.
const MAX_COMMENT_TITLE = 100;
function commentTitle(file) {
    const first = file.statements[0];
    const afterImports = file.statements.find((statement) => !ts.isImportDeclaration(statement));
    for (const statement of [first, afterImports]) {
        if (!statement)
            continue;
        const comments = commentText(file, statement);
        const last = comments.at(-1);
        // Comments following imports must stand apart from the next declaration.
        if (statement !== first &&
            last &&
            !/\r?\n[ \t]*\r?\n/.test(file.text.slice(last.end, statement.getStart(file))))
            continue;
        const text = comments
            .map((comment) => comment.text)
            .join("\n")
            .split("\n")
            .filter((line) => !/^\s*(?:bun|node|eslint|oxlint|biome|@|copyright|license|SPDX)/i.test(line))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
        for (const sentence of text.match(/.*?(?:[.!?](?=\s|$)|$)/g) ?? []) {
            const title = sentence.trim().replace(/[.!?]$/, "");
            if (title &&
                title.length <= MAX_COMMENT_TITLE &&
                !mechanismSentence(title))
                return bounded(title, MAX_TEXT);
        }
    }
    return undefined;
}
function scriptTitle(file) {
    return (commentTitle(file) ??
        bounded(posix
            .basename(file.fileName)
            .replace(/\.[cm]?[jt]sx?$/, "")
            .replace(/[-_](?:e2e|smoke)$/, "")
            .replace(/[-_]+/g, " "), MAX_TEXT));
}
function boundedItems(items) {
    if (items.length <= MAX_ITEMS)
        return items;
    const digest = createHash("sha256")
        .update(JSON.stringify(items))
        .digest("hex")
        .slice(0, 12);
    return [
        ...items.slice(0, MAX_ITEMS - 1),
        `…and ${items.length - MAX_ITEMS + 1} more (sha256 ${digest})`,
    ];
}
function fittedFacts(inspected) {
    const { stepCounts: fullCounts, assertionCounts: fullAssertionCounts, stepHelpers: fullHelpers, preferredOutcomes: preferred, ...plainFacts } = inspected;
    const steps = boundedItems(inspected.steps);
    const expectations = boundedItems(inspected.expectations);
    const stepCounts = boundedCounts(fullCounts, inspected.steps.length);
    const stepHelpers = fullHelpers &&
        Object.fromEntries(Object.entries(fullHelpers).filter(([phrase]) => steps.includes(phrase)));
    const preconditions = new Set(inspected.preconditions ?? []);
    const primary = [
        ...new Set([...(preferred ?? []), ...inspected.expectations]),
    ].filter((phrase) => !preconditions.has(phrase));
    const preferredOutcomes = (primary.length ? primary : inspected.expectations).slice(0, 3);
    return {
        ...plainFacts,
        ...(inspected.preconditions?.length
            ? { preconditions: boundedItems(inspected.preconditions) }
            : {}),
        ...fittedOutcomeLists(inspected, fullAssertionCounts),
        steps,
        expectations,
        ...(stepCounts?.some((count) => count > 1) ? { stepCounts } : {}),
        ...(stepHelpers && Object.keys(stepHelpers).length ? { stepHelpers } : {}),
        ...(preferredOutcomes?.length ? { preferredOutcomes } : {}),
    };
}
function boundedCounts(counts, length) {
    const kept = counts?.slice(0, MAX_ITEMS);
    if (kept && length > MAX_ITEMS)
        kept[MAX_ITEMS - 1] = 1;
    return kept?.some((count) => count > 1) ? kept : undefined;
}
function fittedOutcomeLists(inspected, counts) {
    const assertionCounts = boundedCounts(counts, inspected.assertions.length);
    return {
        interactions: boundedItems(inspected.interactions),
        assertions: boundedItems(inspected.assertions),
        semanticLocators: boundedItems(inspected.semanticLocators),
        ...(inspected.setup ? { setup: boundedItems(inspected.setup) } : {}),
        ...(inspected.unphrasedOutcomes
            ? { unphrasedOutcomes: boundedItems(inspected.unphrasedOutcomes) }
            : {}),
        ...(assertionCounts ? { assertionCounts } : {}),
    };
}
// Running a script test is its product action, so P2 does not apply to it.
function withoutActionDeduction(orientation) {
    const deductions = orientation.deductions.filter(({ principle }) => principle !== "P2");
    return {
        deductions,
        score: Math.max(0, 100 - deductions.reduce((total, { points }) => total + points, 0)),
    };
}
function scriptSyntaxError(file, entries) {
    for (const entry of entries) {
        const error = firstSyntaxError(entry);
        if (error)
            return {
                parses: false,
                facts: [],
                unparsed: [
                    {
                        path: file.fileName,
                        line: entry === file
                            ? file.getLineAndCharacterOfPosition(error.start).line + 1
                            : 1,
                        reason: entry === file
                            ? "script test does not parse"
                            : `script companion ${entry.fileName} does not parse`,
                    },
                ],
            };
    }
    return undefined;
}
function guardsOnly(assertions, fromExports) {
    return (fromExports ||
        (assertions.length > 0 &&
            assertions.every((name) => name === "failure guard")));
}
function inspectionOptions(entries, checks, options) {
    const remember = (node, name, parts, notOutcome = false) => {
        const check = outcomeCheck(node, name, parts);
        if (check) {
            const message = ts.isCallExpression(node)
                ? node.arguments.at(-1)
                : undefined;
            const failure = parts &&
                message &&
                (ts.isStringLiteral(message) ||
                    ts.isNoSubstitutionTemplateLiteral(message)) &&
                failureMessage(message.text)
                ? bounded(message.text)
                : undefined;
            checks.set(node, {
                ...check,
                ...(failure ? { failureMessage: failure } : {}),
                ...(notOutcome ? { notOutcome: true } : {}),
            });
        }
    };
    return {
        ...options,
        companions: entries.slice(1),
        dataAssertion: (call, parts) => {
            const assertion = dataAssertion(call, parts);
            // Keep literal and prerequisite checks for the diff, marked as not
            // outcomes (ADR 0019), so they are never asserted outcomes or proof.
            const comparison = assertion ?? dataAssertion(call, parts, true);
            if (comparison)
                remember(call, comparison.phrase, parts, !assertion);
            if (assertion)
                options.onScriptSupport?.(call.getSourceFile().fileName);
            return assertion;
        },
        guardAssertion: (node) => {
            const assertion = entries.includes(node.getSourceFile())
                ? guardAssertion(node)
                : undefined;
            if (assertion)
                remember(node, assertion.phrase);
            return assertion;
        },
        namedCheck: (call) => {
            if (!referencedFunctions(call.expression).length)
                return undefined;
            const check = namedCheck(call);
            if (check?.kind === "step" || check?.kind === "outcome")
                options.onScriptSupport?.(call.getSourceFile().fileName);
            if (check?.kind === "outcome" ||
                (check?.kind === "ignored" && check.phrase))
                remember(call, check.phrase, undefined, check.kind === "ignored");
            return check;
        },
        skipDeclaration,
        localFile: (node) => entries.includes(node.getSourceFile()),
    };
}
function scriptModules(path, options) {
    const modules = new Map();
    const support = new Set();
    const onSupport = (candidate) => {
        support.add(candidate);
        options.onScriptSupport?.(candidate);
    };
    const resolve = options.resolve &&
        ((specifier) => {
            const loaded = options.resolve(specifier);
            if (loaded) {
                modules.set(loaded.path, loaded.source);
                if (isScriptSupportPath(path, loaded.path, options.scriptPatterns ?? [], options.testLikePath))
                    onSupport(loaded.path);
            }
            return loaded;
        });
    return { modules, support, onSupport, resolve };
}
function importedField(file, options, support) {
    const imported = options.resolve
        ? importedModules(file, options.resolve, (candidate) => support.has(candidate) ||
            isScriptSupportPath(file.fileName, candidate, options.scriptPatterns ?? [], options.testLikePath))
        : [];
    return imported.length ? { importedModules: imported } : {};
}
function readScript(path, source, options = {}) {
    const file = parse(path, source);
    const { modules, support, onSupport, resolve } = scriptModules(path, options);
    const entries = [
        file,
        ...companions(file, resolve, (candidate) => posix.dirname(candidate) === posix.dirname(path) ||
            isScriptTestPath(candidate, options.scriptPatterns ?? []), options.scriptCompanions ?? []),
    ];
    let checks = new Map();
    const syntaxError = scriptSyntaxError(file, entries);
    if (syntaxError)
        return syntaxError;
    const title = scriptTitle(file);
    const inspect = (roots) => {
        checks = new Map();
        return inspectScriptBody(file, title, {
            ...inspectionOptions(entries, checks, {
                ...options,
                onScriptSupport: onSupport,
                ...(resolve ? { resolve } : {}),
            }),
            localFunctions: roots,
            onEvidence: (node) => onSupport(node.getSourceFile().fileName),
        });
    };
    const reachable = (node) => entries.includes(node.getSourceFile()) ? referencedFunctions(node) : [];
    const fromTopLevel = inspect(reachable);
    // Nothing runs at the top level of a scenario module: another script calls
    // its exported functions, so they are where to start reading.
    const fromExports = !fromTopLevel.facts.steps.length &&
        !fromTopLevel.outcomes.length &&
        !checks.size;
    const { outcomes, facts: inspected } = !fromExports
        ? fromTopLevel
        : inspect((node) => node === file ? exportedFunctions(file) : reachable(node));
    const fitted = fittedFacts(inspected);
    if (!inspected.steps.length && !outcomes.length && !checks.size)
        return {
            parses: true,
            facts: [],
            unparsed: [
                {
                    path,
                    line: 1,
                    reason: EMPTY_SCRIPT_TEST,
                },
            ],
        };
    return {
        parses: true,
        unparsed: [],
        facts: [
            {
                id: stableTestId(path, [], ""),
                path,
                line: 1,
                title,
                suite: [],
                ...fitted,
                orientation: withoutActionDeduction(fitted.orientation),
                kind: "script",
                ...(modules.size
                    ? {
                        productionModules: [...modules.keys()]
                            .filter((candidate) => !support.has(candidate))
                            .sort()
                            .slice(0, 1000),
                    }
                    : {}),
                ...importedField(file, options, support),
                ...(checks.size
                    ? { outcomeChecks: fittedChecks([...checks.values()]) }
                    : {}),
                ...(guardsOnly(inspected.assertions, fromExports)
                    ? { guardOutcomesOnly: true }
                    : {}),
                sourceHash: createHash("sha256")
                    .update(entries.map((entry) => entry.text).join("\0"))
                    .update(JSON.stringify([...modules]
                    .filter(([path]) => support.has(path))
                    .sort(([a], [b]) => byCodeUnit(a, b))))
                    .update(JSON.stringify([
                    inspected.interactions,
                    inspected.assertions,
                    inspected.steps,
                    outcomes,
                    inspected.stepCounts,
                    inspected.assertionCounts,
                ]))
                    .digest("hex"),
            },
        ],
    };
}
function fittedChecks(checks) {
    if (checks.length <= MAX_ITEMS)
        return checks;
    return [
        ...checks.slice(0, MAX_ITEMS - 1),
        {
            name: "…",
            condition: `sha256 ${createHash("sha256").update(JSON.stringify(checks)).digest("hex").slice(0, 12)}`,
        },
    ];
}
export function readScriptTest(path, source, options = {}) {
    try {
        return readScript(path, source, options);
    }
    catch (error) {
        if (!(error instanceof ScriptDepthError))
            throw error;
        return {
            parses: true,
            facts: [],
            unparsed: [{ path, line: 1, reason: error.message }],
        };
    }
}
