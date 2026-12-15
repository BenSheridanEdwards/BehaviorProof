import { resolveSwift, swiftCalls, } from "./xcuitest-phrases.js";
import { scanSwift, swiftStatements, } from "./xcuitest-scan.js";
export function swiftSymbols(statements) {
    return new Set(statements.flatMap(({ tokens }) => {
        if (tokens.some(({ text }) => text === "import"))
            return [];
        const at = tokens.findIndex(({ text }) => [
            "func",
            "class",
            "struct",
            "enum",
            "actor",
            "protocol",
            "typealias",
        ].includes(text));
        const name = at < 0 ? undefined : tokens[at + 1]?.text;
        return name ? [name] : [];
    }));
}
function testDirectory(path) {
    const parts = path.split("/").slice(0, -1);
    const at = parts.map((part) => /UITests$/i.test(part)).lastIndexOf(true);
    return parts.slice(0, at < 0 ? parts.length : at + 1).join("/");
}
// Swift shares declarations across files in a target. Use its test directory
// as the boundary, and read only tracked text at the requested ref.
export function swiftHelperResolver(list, read) {
    let paths;
    const targets = new Map();
    return (fromPath) => (name) => {
        if (["print", "sleep"].includes(name))
            return false;
        const directory = testDirectory(fromPath);
        let symbols = targets.get(directory);
        if (!symbols) {
            paths ??= list();
            symbols = new Map();
            for (const path of paths) {
                if (!/\.swift$/i.test(path) || testDirectory(path) !== directory)
                    continue;
                const source = read(path);
                if (!source)
                    continue;
                try {
                    for (const symbol of swiftSymbols(swiftStatements(scanSwift(source)))) {
                        const files = symbols.get(symbol) ?? new Set();
                        files.add(path);
                        symbols.set(symbol, files);
                    }
                }
                catch {
                    // An unread file cannot establish which names it declares.
                }
            }
            targets.set(directory, symbols);
        }
        return [...(symbols.get(name) ?? [])].some((path) => path !== fromPath);
    };
}
export class SwiftCallbacks {
    index;
    inspect;
    assertions = new Map();
    constructor(index, inspect) {
        this.index = index;
        this.inspect = inspect;
    }
    asserts(method, owner) {
        const cached = this.assertions.get(owner) ?? new Map();
        if (cached.has(method))
            return cached.get(method);
        // Mark an active callback before reading it, so recursion cannot expand it.
        cached.set(method, false);
        this.assertions.set(owner, cached);
        const found = this.inspect(method, owner);
        cached.set(method, found);
        return found;
    }
    carries(tokens, scope, owner) {
        const original = tokens.map(({ text }) => text).join("");
        if (scope.callbacks.has(original))
            return true;
        const value = resolveSwift(tokens, scope);
        const text = value.map(({ text }) => text).join("");
        if (scope.testCases.has(text) || scope.callbacks.has(text))
            return true;
        if (value.some(({ text }) => /^XCTAssert|^XCT(?:Fail|Unwrap)$/.test(text)))
            return true;
        const receiver = value.length === 3 && value[1]?.text === "."
            ? resolveSwift(value.slice(0, 1), scope)
                .map(({ text }) => text)
                .join("")
            : undefined;
        const methodName = value.length === 1 && !scope.shadowed.has(text)
            ? text
            : receiver && scope.testCases.has(receiver)
                ? value[2].text
                : undefined;
        const candidates = methodName ? this.index.helpers(owner, methodName) : [];
        const method = candidates.length === 1 ? candidates[0] : undefined;
        return Boolean(method && this.asserts(method, owner));
    }
    localNames(call, scope) {
        const root = call.receiver[0]?.text ?? call.name;
        return [
            ...(scope.shadowed.has(root) ? [] : [root]),
            ...(scope.localCallbacks.get(root) ?? []),
            ...call.args.flatMap((arg) => {
                const tokens = arg[1]?.text === ":" ? arg.slice(2) : arg;
                const name = tokens.map(({ text }) => text).join("");
                const value = resolveSwift(tokens, scope);
                return [
                    ...(scope.localCallbacks.get(name) ?? []),
                    ...(value.length === 1 ? [value[0].text] : []),
                    ...swiftCalls(value).map((nested) => nested.receiver[0]?.text ?? nested.name),
                ];
            }),
        ];
    }
    indirect(call, scope, owner) {
        const bound = scope.values.get(call.name);
        return (scope.callbacks.has(call.name) ||
            Boolean(bound && this.carries(bound, scope, owner)) ||
            call.args.some((arg) => this.carries(arg[1]?.text === ":" ? arg.slice(2) : arg, scope, owner)));
    }
}
