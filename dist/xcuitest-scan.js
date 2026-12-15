export class SwiftProblem extends Error {
    line;
    detail;
    constructor(line, detail) {
        super(detail);
        this.line = line;
        this.detail = detail;
    }
}
function stringEnd(source, start, line, interpolation = false) {
    if (!["#", '"'].includes(source[start]))
        return undefined;
    let hashesAt = start;
    while (source[hashesAt] === "#") {
        hashesAt += 1;
        if (hashesAt - start > 128)
            throw new SwiftProblem(line, "raw string delimiter exceeds the read bound");
    }
    const opening = /^(#*)("""|")/.exec(source.slice(start));
    if (!opening)
        return undefined;
    const hashes = opening[1];
    const quote = opening[2];
    const closing = quote + hashes;
    let at = start + opening[0].length;
    while (at < source.length) {
        if (source.startsWith(closing, at))
            return at + closing.length;
        if (interpolation && source.startsWith(`\\${hashes}(`, at)) {
            at = interpolationEnd(source, at + hashes.length + 2, line);
            continue;
        }
        if (source.startsWith(`\\${hashes}`, at))
            at += hashes.length + 2;
        else {
            if (quote === '"' && /[\r\n]/.test(source[at]))
                throw new SwiftProblem(line, "unterminated string");
            at += 1;
        }
    }
    throw new SwiftProblem(line, "unterminated string");
}
function interpolationEnd(source, start, line) {
    let at = start;
    let depth = 1;
    while (at < source.length && depth) {
        const quoted = stringEnd(source, at, line, true);
        if (quoted !== undefined)
            at = quoted;
        else if (source.startsWith("//", at)) {
            const end = source.indexOf("\n", at);
            at = end < 0 ? source.length : end;
        }
        else if (source.startsWith("/*", at))
            at = commentEnd(source, at, line);
        else {
            if (source.startsWith("#/", at))
                throw new SwiftProblem(line, "regex interpolation is unread");
            if (source[at] === "(")
                depth += 1;
            if (source[at] === ")")
                depth -= 1;
            at += 1;
        }
    }
    if (depth)
        throw new SwiftProblem(line, "unterminated interpolation");
    return at;
}
function commentEnd(source, start, line) {
    let depth = 1;
    let at = start + 2;
    while (at < source.length && depth) {
        if (source.startsWith("/*", at)) {
            depth += 1;
            at += 2;
        }
        else if (source.startsWith("*/", at)) {
            depth -= 1;
            at += 2;
        }
        else
            at += 1;
    }
    if (depth)
        throw new SwiftProblem(line, "unterminated comment");
    return at;
}
export function scanSwift(source, options = {}) {
    if (source.length > 1_048_576)
        throw new SwiftProblem(1, "file exceeds the read bound");
    const tokens = [];
    let at = 0;
    let line = 1;
    while (at < source.length) {
        const start = at;
        const startLine = line;
        let keep = false;
        if (/\s|\uFEFF/.test(source[at]))
            at += source.startsWith("\r\n", at) ? 2 : 1;
        else if (source.startsWith("//", at)) {
            const end = source.slice(at).search(/[\r\n]/);
            at = end < 0 ? source.length : at + end;
        }
        else if (source.startsWith("/*", at))
            at = commentEnd(source, at, line);
        else {
            const end = stringEnd(source, at, line, options.interpolation === true);
            const token = /^[A-Za-z_$][\w$]*|^\d+(?:\.\d+)?|^(?:==|!=|<=|>=|&&|\|\||\+=|->|\?\?)/.exec(source.slice(at));
            at = end ?? at + (token?.[0].length ?? 1);
            keep = true;
        }
        const text = source.slice(start, at);
        if (keep)
            tokens.push({ text, start, end: at, line: startLine });
        line += (text.match(/\r\n?|\n/g) ?? []).length;
    }
    return tokens;
}
export function matching(tokens) {
    const stack = [];
    const pairs = new Map();
    const closings = new Map([
        ["(", ")"],
        ["[", "]"],
        ["{", "}"],
    ]);
    for (const [at, token] of tokens.entries()) {
        if (closings.has(token.text)) {
            stack.push(at);
            if (stack.length > 128)
                throw new SwiftProblem(token.line, "nesting exceeds the read bound");
        }
        else if ([")", "]", "}"].includes(token.text)) {
            const open = stack.pop();
            if (open === undefined || closings.get(tokens[open].text) !== token.text)
                throw new SwiftProblem(token.line, "unmatched bracket or brace");
            pairs.set(open, at);
        }
    }
    if (stack.length)
        throw new SwiftProblem(tokens[stack[0]].line, "unclosed bracket or brace");
    return pairs;
}
function continues(previous, next) {
    return ([
        ".",
        ",",
        ":",
        "=",
        "||",
        "&&",
        "+",
        "->",
        "guard",
        "if",
        "while",
        "for",
        "switch",
    ].includes(previous.text) ||
        [
            ".",
            "{",
            "else",
            "||",
            "&&",
            "+",
            "??",
            "?",
            ":",
            "->",
            "throws",
            "rethrows",
            "async",
        ].includes(next.text));
}
export function swiftStatements(tokens) {
    const pairs = matching(tokens);
    function nextCase(start, end) {
        let at = start;
        while (at < end && !["case", "default"].includes(tokens[at].text)) {
            at = pairs.has(at) ? pairs.get(at) + 1 : at + 1;
        }
        return at;
    }
    function range(start, end) {
        const result = [];
        let first = start;
        let at = start;
        const flush = (until, body, endLine) => {
            if (until > first)
                result.push({
                    tokens: tokens.slice(first, until),
                    line: tokens[first].line,
                    end: endLine ?? tokens[until - 1].line,
                    ...(body ? { body } : {}),
                });
        };
        while (at < end) {
            const token = tokens[at];
            const previous = tokens[at - 1];
            if (at > first &&
                previous &&
                token.line > previous.line &&
                !continues(previous, token)) {
                flush(at);
                first = at;
            }
            if (token.text === ":" &&
                ["case", "default"].includes(tokens[first]?.text ?? "")) {
                const next = nextCase(at + 1, end);
                flush(at, range(at + 1, next), tokens[next - 1].line);
                first = next;
                at = next;
            }
            else if (token.text === ";") {
                flush(at);
                first = ++at;
            }
            else if (token.text === "{") {
                const close = pairs.get(at);
                flush(at, range(at + 1, close), tokens[close].line);
                at = close + 1;
                first = at;
            }
            else if (["(", "["].includes(token.text))
                at = pairs.get(at) + 1;
            else
                at += 1;
        }
        flush(end);
        return result;
    }
    return range(0, tokens.length);
}
export function splitSwift(tokens, separator = ",") {
    const pairs = matching(tokens);
    const result = [];
    let first = 0;
    for (let at = 0; at < tokens.length; at += 1) {
        if (pairs.has(at))
            at = pairs.get(at);
        else if (tokens[at].text === separator) {
            result.push(tokens.slice(first, at));
            first = at + 1;
        }
    }
    if (first < tokens.length)
        result.push(tokens.slice(first));
    return result;
}
export function swiftString(text) {
    if (!text)
        return undefined;
    const opening = /^(#*)("""|")/.exec(text);
    if (!opening)
        return undefined;
    const hashes = opening[1];
    const quote = opening[2];
    let value = text.slice(opening[0].length, -(quote.length + hashes.length));
    if (quote === '"""') {
        const indent = /\n([\t ]*)$/.exec(value)?.[1] ?? "";
        value = value.replace(/^\r?\n/, "").replace(/\r?\n[\t ]*$/, "");
        value = value
            .split("\n")
            .map((line) => line.startsWith(indent) ? line.slice(indent.length) : line)
            .join("\n");
    }
    const escape = `\\${hashes}`;
    if (value.includes(`${escape}(`))
        return undefined;
    const escapes = new Map([
        ["n", "\n"],
        ["r", "\r"],
        ["t", "\t"],
        ['"', '"'],
        ["\\", "\\"],
        ["0", "\0"],
    ]);
    const pattern = new RegExp(`\\\\${hashes}(u\\{[\\da-f]+\\}|.)`, "gi");
    return value.replace(pattern, (whole, char) => {
        if (!char.startsWith("u{"))
            return escapes.get(char) ?? whole;
        const code = Number.parseInt(char.slice(2, -1), 16);
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });
}
