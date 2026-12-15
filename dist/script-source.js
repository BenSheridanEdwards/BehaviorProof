import { createHash } from "node:crypto";
import ts from "typescript";
export function bounded(text, cap = 512) {
    if (text.length <= cap)
        return text;
    const hash = createHash("sha256").update(text).digest("hex").slice(0, 12);
    const marker = `… [cut, sha256 ${hash}]`;
    return text.slice(0, cap - marker.length) + marker;
}
export function mechanismSentence(title) {
    return (/\b(?:always fails|unfixed source|as UTF-?\d+)\b/i.test(title) ||
        /^the server lists .+ as .+ servers do\b/i.test(title) ||
        /^(?:runs?\b|drives\b|starts?\b|uses\b|writes\b|launches\b|spawns\b|open\b|pass\b|needs\b|bun\b|node\b|phase\b|all phases\b|both phases\b|no (?:account|credentials|provider|network)\b|the (?:file|seeded app|check)\b|a local page is\b|eslint|oxlint|biome|@|copyright|license|SPDX)/i.test(title));
}
const printer = ts.createPrinter({ removeComments: true });
export function conditionSource(node) {
    // Literals stay out of the layout clean-up below, so a change inside a
    // string, template or regular expression is still a change.
    const literals = [];
    const hold = (text) => ts.factory.createIdentifier(`\uE000${literals.push(text) - 1}\uE001`);
    const normalised = ts.transform(node, [
        (context) => {
            const visit = (item) => {
                if (ts.isParenthesizedExpression(item))
                    return ts.visitNode(item.expression, visit);
                if (ts.isStringLiteral(item))
                    return hold(JSON.stringify(item.text));
                if (ts.isNoSubstitutionTemplateLiteral(item) ||
                    ts.isTemplateExpression(item) ||
                    ts.isRegularExpressionLiteral(item))
                    return hold(item.getText());
                return ts.visitEachChild(item, visit, context);
            };
            return (root) => ts.visitNode(root, visit);
        },
    ]);
    try {
        // The printer keeps the source's line breaks and trailing commas. Neither
        // changes what a condition checks.
        return bounded(printer
            .printNode(ts.EmitHint.Unspecified, normalised.transformed[0], node.getSourceFile())
            .replace(/\s*\n\s*(?=\??\.[^.])/g, "")
            .replace(/,\s*(?=[)\]}])/g, " ")
            .replace(/\s*\n\s*(?=[)\]}])/g, " ")
            .replace(/\s*\n\s*/g, " ")
            .replace(/([([]) (?=\S)/g, "$1")
            .replace(/(?<=\S) ([)\]])/g, "$1")
            .trim()
            .replace(/\uE000(\d+)\uE001/g, (_, index) => literals[Number(index)]));
    }
    finally {
        normalised.dispose();
    }
}
