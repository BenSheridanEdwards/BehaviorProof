import ts from "typescript";
export class ScriptDepthError extends Error {
    constructor() {
        super("script local function depth exceeds 64");
    }
}
function bindingNames(name) {
    return ts.isIdentifier(name)
        ? [name.text]
        : name.elements.flatMap((element) => ts.isBindingElement(element) ? bindingNames(element.name) : []);
}
const scopes = new WeakMap();
function addBindings(index, item) {
    for (const bound of bindingNames(item.name))
        index.set(bound, item);
}
function shadows(scope, name) {
    if (ts.isFunctionLike(scope))
        return scope.parameters.some((param) => bindingNames(param.name).includes(name));
    if (ts.isCatchClause(scope))
        return (!!scope.variableDeclaration &&
            bindingNames(scope.variableDeclaration.name).includes(name));
    if (ts.isForStatement(scope))
        return (!!scope.initializer &&
            ts.isVariableDeclarationList(scope.initializer) &&
            scope.initializer.declarations.some((item) => bindingNames(item.name).includes(name)));
    return false;
}
function declaration(scope, name) {
    let index = scopes.get(scope);
    if (!index) {
        index = new Map();
        for (const statement of scope.statements) {
            if (ts.isFunctionDeclaration(statement) && statement.name)
                index.set(statement.name.text, statement);
            if (ts.isVariableStatement(statement))
                for (const item of statement.declarationList.declarations)
                    addBindings(index, item);
        }
        scopes.set(scope, index);
    }
    return index.get(name);
}
function expressionFunctions(node, seen) {
    if (ts.isIdentifier(node))
        return namedFunctions(node.text, node, seen);
    if (ts.isArrayLiteralExpression(node))
        return node.elements.flatMap((element) => expressionFunctions(element, seen));
    if (ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        ts.isSatisfiesExpression(node))
        return expressionFunctions(node.expression, seen);
    return [];
}
function declaredFunctions(item, seen) {
    if (seen.has(item))
        return [];
    seen.add(item);
    if (item.name && !ts.isIdentifier(item.name))
        return [];
    const fn = ts.isVariableDeclaration(item) ? item.initializer : item;
    if (!fn)
        return [];
    if ((ts.isFunctionDeclaration(fn) ||
        ts.isArrowFunction(fn) ||
        ts.isFunctionExpression(fn)) &&
        fn.body)
        return [{ body: fn.body, name: item.name?.getText() ?? "callback" }];
    return expressionFunctions(fn, seen);
}
function loopBinding(loop, name) {
    return (ts.isVariableDeclarationList(loop.initializer) &&
        loop.initializer.declarations.some((item) => bindingNames(item.name).includes(name)));
}
function namedFunctions(name, from, seen) {
    for (let scope = from.parent; scope; scope = scope.parent) {
        if (shadows(scope, name))
            return [];
        if (ts.isForOfStatement(scope) && loopBinding(scope, name)) {
            const simple = ts.isVariableDeclarationList(scope.initializer) &&
                scope.initializer.declarations.some((item) => ts.isIdentifier(item.name) && item.name.text === name);
            return simple ? expressionFunctions(scope.expression, seen) : [];
        }
        if (!ts.isBlock(scope) && !ts.isSourceFile(scope))
            continue;
        const item = declaration(scope, name);
        if (item)
            return declaredFunctions(item, seen);
    }
    return [];
}
function referenceContainer(node) {
    return (ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        ts.isSatisfiesExpression(node) ||
        ts.isNonNullExpression(node) ||
        ts.isConditionalExpression(node) ||
        ts.isArrayLiteralExpression(node) ||
        ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node) ||
        ts.isObjectLiteralExpression(node));
}
// Electron scripts also pass a local function's source to the browser.
// Merely inspecting a function's name or serialising it elsewhere is no proof.
function serializedForBrowser(property) {
    if (property.name.text !== "toString")
        return false;
    for (let node = property.parent; node; node = node.parent) {
        if (ts.isFunctionLike(node))
            return false;
        if (ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            ["executeJavaScript", "evaluate", "evaluateHandle"].includes(node.expression.name.text))
            return true;
    }
    return false;
}
function functionReference(node) {
    let child = node;
    for (let parent = child.parent; parent; parent = parent.parent) {
        if (ts.isCallExpression(parent))
            return (parent.expression === child ||
                parent.arguments.some((argument) => argument === child));
        if (ts.isPropertyAccessExpression(parent))
            return (parent.expression === child &&
                (serializedForBrowser(parent) ||
                    (["call", "apply"].includes(parent.name.text) &&
                        ts.isCallExpression(parent.parent) &&
                        parent.parent.expression === parent)));
        if (ts.isPropertyAssignment(parent) && parent.initializer !== child)
            return false;
        if (!referenceContainer(parent))
            return false;
        child = parent;
    }
    return false;
}
export function referencedFunctions(node) {
    return ts.isIdentifier(node) && functionReference(node)
        ? namedFunctions(node.text, node, new Set())
        : [];
}
// A file that only exports its scenarios runs them from another script. Its
// exported functions are where its behaviour is.
export function exportedFunctions(file) {
    return file.statements.flatMap((statement) => ts.isFunctionDeclaration(statement) &&
        statement.body &&
        statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
        ? [{ body: statement.body, name: statement.name?.text ?? "scenario" }]
        : []);
}
export function stepHelperName(node, script, names) {
    script?.onEvidence?.(node);
    return script?.companionPath(node) ?? names.at(-1);
}
