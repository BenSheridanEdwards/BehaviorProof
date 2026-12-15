import { posix } from "node:path";
import ts from "typescript";
import { referencedFunctions, ScriptDepthError } from "./script-functions.js";
import { parse } from "./extract-source.js";
export function companions(file, resolve, allowed, preloads = []) {
    if (!resolve)
        return [];
    const found = new Map();
    const load = (path) => {
        if (!allowed(path) || found.has(path))
            return;
        const loaded = resolve(`/${path}`);
        if (loaded && allowed(loaded.path) && loaded.path !== file.fileName)
            found.set(loaded.path, parse(loaded.path, loaded.source));
    };
    for (const path of preloads)
        load(path);
    const reached = new Set();
    const pending = [
        { node: file, depth: 0 },
    ];
    while (pending.length) {
        const { node, depth } = pending.pop();
        if (skipDeclaration(node))
            continue;
        for (const local of referencedFunctions(node)) {
            if (reached.has(local.body))
                continue;
            if (depth >= 64)
                throw new ScriptDepthError();
            reached.add(local.body);
            pending.push({ node: local.body, depth: depth + 1 });
        }
        const path = companionPath(node, file);
        if (path)
            load(path);
        const children = [];
        ts.forEachChild(node, (child) => {
            children.push(child);
        });
        for (const child of children.reverse())
            pending.push({ node: child, depth });
    }
    return [...found.values()];
}
function launcherArgument(node) {
    let child = node;
    for (let parent = node.parent; parent; parent = parent.parent) {
        if (ts.isCallExpression(parent)) {
            const name = ts.isPropertyAccessExpression(parent.expression)
                ? parent.expression.name.text
                : parent.expression.getText();
            if (parent.arguments.some((argument) => argument === child) &&
                /^(?:spawn(?:Sync)?|fork|exec(?:File)?(?:Sync)?|run\w*|build\w*)$/i.test(name))
                return true;
            if (name !== "join")
                return false;
        }
        else if (!ts.isArrayLiteralExpression(parent) &&
            !ts.isParenthesizedExpression(parent))
            return false;
        child = parent;
    }
    return false;
}
function companionPath(node, file) {
    if (!ts.isStringLiteral(node) ||
        !/\.[cm]?[jt]s$/.test(node.text) ||
        !launcherArgument(node))
        return undefined;
    const sibling = !node.text.includes("/") || node.text.startsWith("./");
    const path = sibling
        ? posix.join(posix.dirname(file.fileName), node.text)
        : node.text;
    return !path.startsWith("/") && !path.split("/").includes("..")
        ? path
        : undefined;
}
export function skipDeclaration(node) {
    return (ts.isFunctionDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        (ts.isVariableDeclaration(node) &&
            !!node.initializer &&
            (ts.isArrowFunction(node.initializer) ||
                ts.isFunctionExpression(node.initializer))));
}
