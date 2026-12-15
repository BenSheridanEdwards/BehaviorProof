import ts from "typescript";
import { inE2EDirectory } from "./capture-paths.js";
import { MAX_TEXT, MAX_REMOVED_LITERALS, MAX_REMOVED_LITERALS_PER_FILE, MAX_ITEMS, } from "./artifact.js";
import { scanSwift, swiftString } from "./xcuitest-scan.js";
import { scanPython, stringValue } from "./unittest-scan.js";
import { quotedExpectationLiterals } from "./test-evidence.js";
const breaks = (text) => (text.match(/\r\n?|\n/g) ?? []).length;
function pythonLiterals(source) {
    source = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const result = [];
    let at = 0;
    let line = 1;
    for (const statement of scanPython(source)) {
        for (const token of statement.tokens) {
            const skipped = /^(?:\s+|#[^\n]*(?:\n|$)|\\\n)+/.exec(source.slice(at))?.[0] ?? "";
            line += breaks(skipped);
            at += skipped.length;
            if (!source.startsWith(token, at))
                return [];
            const endLine = line + breaks(token);
            const value = stringValue(token);
            if (value !== undefined)
                result.push({ value, raw: token, line, endLine });
            line = endLine;
            at += token.length;
        }
    }
    return result;
}
function literals(path, source) {
    try {
        if (/\.swift$/i.test(path))
            return scanSwift(source).flatMap((token) => {
                const value = swiftString(token.text);
                return value === undefined
                    ? []
                    : [
                        {
                            value,
                            raw: token.text,
                            line: token.line,
                            endLine: token.line + breaks(token.text),
                        },
                    ];
            });
        if (/\.py$/i.test(path))
            return pythonLiterals(source);
        const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
        const result = [];
        const visit = (node) => {
            if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
                result.push({
                    value: node.text,
                    raw: node.getText(parsed),
                    line: parsed.getLineAndCharacterOfPosition(node.getStart(parsed)).line +
                        1,
                    endLine: parsed.getLineAndCharacterOfPosition(node.end).line + 1,
                });
            ts.forEachChild(node, visit);
        };
        visit(parsed);
        return result;
    }
    catch {
        return [];
    }
}
function removedRanges(patch) {
    return [
        ...patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm),
    ].flatMap((match) => {
        const start = Number(match[1]);
        const count = match[2] === undefined ? 1 : Number(match[2]);
        return count ? [[start, start + count - 1]] : [];
    });
}
export function isProductionText(path) {
    return !(inE2EDirectory(path) ||
        /(?:^|\/)(?:tests?|__tests__|specs?)(?:\/|$)/i.test(path) ||
        /(?:^|\/)[^/]*Tests(?:\/|$)/.test(path) ||
        /(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.(?:py|go))$/i.test(path) ||
        /(?:^|\/)[^/]+Tests?\.(?:swift|java|kt|cs)$/.test(path));
}
export function productionLiteralPaths(listed, cap, isProduction) {
    const paths = listed.fields.filter(isProductionText);
    if (!listed.complete || paths.length > cap)
        return undefined;
    return paths.filter(isProduction);
}
function headLiterals(reads) {
    const paths = reads.productionPaths();
    if (!paths)
        return undefined;
    reads.readHead(paths);
    const heads = [];
    let bytes = 0;
    for (const path of paths) {
        const source = reads.head(path);
        if (source === undefined)
            return undefined;
        if (source.includes("\0"))
            continue;
        bytes += Buffer.byteLength(source);
        if (bytes > 8_388_608)
            return undefined;
        heads.push({ source, literals: literals(path, source) });
    }
    return { heads, bytes };
}
// Hints only. An incomplete production search cannot rule out retained text.
// Search at most 8 MiB of head production text and changed base files.
function canRemoveLiterals(change) {
    return change.status !== "added" && !change.commentOnly;
}
export function collectRemovedLiterals(changes, reads, tests) {
    if (changes.every((change) => !canRemoveLiterals(change)))
        return [];
    const head = headLiterals(reads);
    if (!head)
        return [];
    const { heads } = head;
    const quoted = [...new Set(tests.flatMap(quotedExpectationLiterals))];
    let bytes = head.bytes;
    const removed = [];
    for (const change of changes) {
        if (!canRemoveLiterals(change))
            continue;
        const path = change.previousPath ?? change.path;
        const source = reads.base(path);
        if (source === undefined)
            continue;
        bytes += Buffer.byteLength(source);
        if (bytes > 8_388_608)
            return [];
        removed.push(...removedInFile(path, source, {
            heads,
            quoted,
            patch: reads.patch,
            remaining: MAX_REMOVED_LITERALS - removed.length,
        }));
        if (removed.length === MAX_REMOVED_LITERALS)
            return removed;
    }
    return removed;
}
function removedInFile(path, source, options) {
    const candidates = literals(path, source).filter(({ value }) => value.length >= 6 &&
        value.length <= MAX_TEXT &&
        value.trim() &&
        !options.heads.some((head) => head.source.includes(value) ||
            head.literals.some((literal) => literal.value.includes(value))));
    if (!candidates.length)
        return [];
    const patch = options.patch(path);
    if (patch === undefined)
        return [];
    const ranges = removedRanges(patch);
    const seen = new Set();
    const removed = [];
    for (const literal of candidates) {
        if (!ranges.some(([start, end]) => literal.line <= end && literal.endLine >= start) ||
            seen.has(literal.value))
            continue;
        const retainedFragments = retainedText(literal.value, options.quoted, options.heads);
        if (retainedFragments.length > MAX_ITEMS)
            continue;
        removed.push({
            path,
            line: literal.line,
            value: literal.value,
            ...retainedField(retainedFragments),
            ...removedLineField(literal, options.quoted, ranges),
        });
        seen.add(literal.value);
        if (removed.length ===
            Math.min(MAX_REMOVED_LITERALS_PER_FILE, options.remaining))
            break;
    }
    return removed;
}
// Multiline values can decode escapes or span lines. Keep only exact text
// on removed source lines; an empty map means only the string's start is known.
function removedLineField(literal, quoted, ranges) {
    if (literal.line === literal.endLine)
        return {};
    const lines = literal.raw
        .split(/\r\n?|\n/)
        .map((text, i) => ({
        text,
        line: literal.line + i,
    }))
        .filter(({ line }) => ranges.some(([start, end]) => line >= start && line <= end));
    const entries = quoted
        .filter((text) => literal.value.includes(text))
        .slice(0, MAX_ITEMS)
        .flatMap((text) => {
        const match = lines.find((line) => line.text.includes(text));
        return match ? [[text, match.line]] : [];
    });
    return { removedLines: Object.fromEntries(entries) };
}
function retainedText(value, quoted, heads) {
    return quoted.filter((fragment) => value.includes(fragment) &&
        heads.some((head) => head.source.includes(fragment) ||
            head.literals.some((literal) => literal.value.includes(fragment))));
}
function retainedField(retainedFragments) {
    return retainedFragments.length ? { retainedFragments } : {};
}
// A source shown on a test fact starts at the test's declaration line.
// Name an assertion's literal line only when that literal occurs once there;
// helper outcomes or a cut source keep the test's own declaration location.
export function withLiteralLocations(tests, removed) {
    if (!removed.length)
        return tests;
    return tests.map((test) => {
        if (!test.source)
            return test;
        const tokens = literals(test.path, test.source);
        const entries = tokens
            .filter(({ value }) => value.length >= 6 &&
            removed.some((literal) => literal.value.includes(value) &&
                !literal.retainedFragments?.includes(value)) &&
            test.expectations.some((expectation) => expectation.includes(JSON.stringify(value))) &&
            tokens.filter((token) => token.value === value).length === 1)
            .map(({ value, line }) => [value, test.line + line - 1]);
        return entries.length
            ? { ...test, literalLines: Object.fromEntries(entries) }
            : test;
    });
}
