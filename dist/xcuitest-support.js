import { createHash } from "node:crypto";
import { stableTestId } from "./extract.js";
const hash = (value) => createHash("sha256").update(value).digest("hex");
function tree(item) {
    return [item.tokens.map(({ text }) => text), (item.body ?? []).map(tree)];
}
function names(item) {
    return [
        ...item.tokens.map(({ text }) => text),
        ...(item.body ?? []).flatMap(names),
    ];
}
// Ambiguous Swift dispatch keeps the previous whole-file comparison.
export function swiftSupportUnits(context) {
    const { path, index, statements, facts, unparsed } = context;
    // SAFETY: Swift names must not collide with Object prototype properties.
    const units = Object.create(null);
    units["<file>"] = { hash: context.hash, refs: [] };
    const tokens = statements.flatMap(names);
    if (unparsed.length ||
        tokens.some((text) => /^(?:self|super|extension|protocol|selector|NSSelectorFromString|perform|value|setValue)$/.test(text) || text.includes("\\(")))
        units["<fallback>"] = { hash: "", refs: [] };
    const add = (key, items) => {
        if (units[key] && key !== "<module>")
            units["<fallback>"] = { hash: "", refs: [] };
        units[key] = {
            hash: hash((units[key]?.hash ?? "") + JSON.stringify(items.map(tree))),
            refs: [
                ...new Set([...(units[key]?.refs ?? []), ...items.flatMap(names)]),
            ],
        };
    };
    const testIds = new Set(facts.map(({ id }) => id));
    const visit = (items, owner) => {
        for (const item of items) {
            const words = item.tokens.map(({ text }) => text);
            if (words.includes("import"))
                continue;
            const at = words.findIndex((word) => ["func", "var", "let", "class", "struct", "enum"].includes(word));
            const kind = words[at];
            const name = words[at + 1];
            const declared = declaredName(at, name);
            if (kind === "class" &&
                declared &&
                index.classes.get(name)?.bases.includes("XCTestCase")) {
                add(name, [{ ...item, body: [] }]);
                visit(item.body ?? [], name);
            }
            else {
                const id = owner && kind === "func" ? stableTestId(path, [owner], name) : "";
                const test = testIds.has(id);
                if (test)
                    units[id] = { hash: "", refs: [...names(item), owner] };
                if (automatic(words, name))
                    add("<module>", [item]);
                else if (!test)
                    add(declared ? name : "<module>", [item]);
            }
            if (uncertain(item, kind))
                units["<fallback>"] = { hash: "", refs: [] };
        }
    };
    visit(statements);
    return units;
}
function uncertain(item, kind) {
    if (kind === "func")
        return !!item.body?.some((child) => child.body);
    if (kind === "var" || kind === "let")
        return !!item.body;
    return (kind === "class" && !item.tokens.some(({ text }) => text === "XCTestCase"));
}
// Multi-bindings and initialisers may run without a named reference.
function automatic(words, name) {
    return (words.includes("override") ||
        /^(?:setUp|tearDown)/.test(name ?? "") ||
        (words.some((word) => word === "var" || word === "let") &&
            words.some((word) => word === "," || word === "(")));
}
function declaredName(at, name) {
    return at >= 0 && !!name && /^[A-Za-z_][A-Za-z_0-9]*$/.test(name);
}
