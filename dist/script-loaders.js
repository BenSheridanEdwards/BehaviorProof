import ts from "typescript";
// Which syntax in a script test loads a module as the script runs. Capture
// links a file only when it is sure: anything else stays unknown reach.
function literal(node) {
    return node &&
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        ? node.text
        : undefined;
}
// TypeScript erases `import type`, `export type` and a list of type-only
// names, so none of them loads a module.
function typeOnly(node) {
    if (ts.isExportDeclaration(node)) {
        const names = node.exportClause;
        return (node.isTypeOnly ||
            (!!names &&
                ts.isNamedExports(names) &&
                names.elements.length > 0 &&
                names.elements.every((element) => element.isTypeOnly)));
    }
    const clause = node.importClause;
    if (clause?.isTypeOnly)
        return true;
    const bound = clause?.namedBindings;
    return (!clause?.name &&
        !!bound &&
        ts.isNamedImports(bound) &&
        bound.elements.length > 0 &&
        bound.elements.every((element) => element.isTypeOnly));
}
const NODE_MODULE = new Set(["module", "node:module"]);
function declarationsOf(checker, node) {
    return checker.getSymbolAtLocation(node)?.declarations ?? [];
}
function onlyDeclaration(checker, node, test) {
    const declarations = declarationsOf(checker, node);
    return declarations.length === 1 && test(declarations[0]);
}
function constant(declaration) {
    return (ts.isVariableDeclarationList(declaration.parent) &&
        (declaration.parent.flags & ts.NodeFlags.Const) !== 0);
}
// `require("module")` or `require("node:module")` with the global require.
function requiresNodeModule(checker, value) {
    return (!!value &&
        ts.isCallExpression(value) &&
        ts.isIdentifier(value.expression) &&
        value.expression.text === "require" &&
        declarationsOf(checker, value.expression).length === 0 &&
        NODE_MODULE.has(literal(value.arguments[0]) ?? ""));
}
function fromNodeModule(node) {
    for (let parent = node.parent; parent; parent = parent.parent)
        if (ts.isImportDeclaration(parent))
            return (!typeOnly(parent) &&
                NODE_MODULE.has(literal(parent.moduleSpecifier) ?? ""));
    return false;
}
// A name bound to Node's `module` itself: a namespace or default import, or
// a constant `require("module")`.
function nodeModuleObject(checker) {
    return (declaration) => ts.isNamespaceImport(declaration) || ts.isImportClause(declaration)
        ? fromNodeModule(declaration)
        : ts.isVariableDeclaration(declaration) &&
            ts.isIdentifier(declaration.name) &&
            constant(declaration) &&
            requiresNodeModule(checker, declaration.initializer);
}
// A name bound to Node's `createRequire`, under any alias: an import from
// `module`, or a destructured constant `require("module")`.
function createRequireBinding(checker) {
    return (declaration) => {
        if (ts.isImportSpecifier(declaration))
            return (!declaration.isTypeOnly &&
                (declaration.propertyName ?? declaration.name).text ===
                    "createRequire" &&
                fromNodeModule(declaration));
        if (!ts.isBindingElement(declaration))
            return false;
        const name = declaration.propertyName ?? declaration.name;
        const pattern = declaration.parent.parent;
        return (ts.isIdentifier(name) &&
            name.text === "createRequire" &&
            ts.isVariableDeclaration(pattern) &&
            constant(pattern) &&
            requiresNodeModule(checker, pattern.initializer));
    };
}
function nodeCreateRequire(checker, callee) {
    if (ts.isPropertyAccessExpression(callee))
        return (callee.name.text === "createRequire" &&
            ts.isIdentifier(callee.expression) &&
            onlyDeclaration(checker, callee.expression, nodeModuleObject(checker)));
    return (ts.isIdentifier(callee) &&
        onlyDeclaration(checker, callee, createRequireBinding(checker)));
}
// Only the script's own location anchors a loader: `import.meta.url`, or
// the global `__filename`. Any other anchor stays unknown reach.
function ownLocation(checker, anchor) {
    if (!anchor)
        return false;
    if (ts.isIdentifier(anchor))
        return (anchor.text === "__filename" &&
            declarationsOf(checker, anchor).length === 0);
    return (ts.isPropertyAccessExpression(anchor) &&
        anchor.name.text === "url" &&
        ts.isMetaProperty(anchor.expression) &&
        anchor.expression.keywordToken === ts.SyntaxKind.ImportKeyword);
}
// `const load = createRequire(import.meta.url)`, with Node's createRequire.
function nodeLoader(checker) {
    return (declaration) => {
        if (!ts.isVariableDeclaration(declaration) ||
            !constant(declaration) ||
            !declaration.initializer ||
            !ts.isCallExpression(declaration.initializer))
            return false;
        const call = declaration.initializer;
        return (call.arguments.length === 1 &&
            nodeCreateRequire(checker, call.expression) &&
            ownLocation(checker, call.arguments[0]));
    };
}
// A write to any `createRequire` property, wherever it sits.
function writesCreateRequire(node) {
    const named = (ts.isPropertyAccessExpression(node) &&
        node.name.text === "createRequire") ||
        (ts.isElementAccessExpression(node) &&
            literal(node.argumentExpression) === "createRequire");
    if (!named)
        return false;
    const parent = node.parent;
    return ((ts.isBinaryExpression(parent) &&
        parent.left === node &&
        parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ||
        ts.isDeleteExpression(parent) ||
        ts.isPrefixUnaryExpression(parent) ||
        ts.isPostfixUnaryExpression(parent));
}
// `m.createRequire(...)`: the one use of Node's module object that leaves
// it as it was.
function callsCreateRequire(node) {
    const access = node.parent;
    return (ts.isPropertyAccessExpression(access) &&
        access.expression === node &&
        access.name.text === "createRequire" &&
        ts.isCallExpression(access.parent) &&
        access.parent.expression === access);
}
function declarationName(node) {
    const parent = node.parent;
    return ((ts.isNamespaceImport(parent) ||
        ts.isImportClause(parent) ||
        ts.isVariableDeclaration(parent)) &&
        parent.name === node);
}
// Node's module object leaves capture's sight when the script uses it any
// way but `m.createRequire(...)`: an assignment, Object.assign, a call that
// takes it, an export. So does `require("module")` outside a constant.
function moduleObjectEscapes(checker, node) {
    if (requiresNodeModule(checker, node)) {
        const parent = node.parent;
        return !(ts.isVariableDeclaration(parent) &&
            parent.initializer === node &&
            constant(parent));
    }
    return (ts.isIdentifier(node) &&
        !declarationName(node) &&
        declarationsOf(checker, node).some(nodeModuleObject(checker)) &&
        !callsCreateRequire(node));
}
// When the script may change Node's `createRequire`, no loader in it is
// trusted, so the files it loads stay unknown reach.
function tampered(checker, file) {
    let found = false;
    const visit = (node) => {
        if (found)
            return;
        found = writesCreateRequire(node) || moduleObjectEscapes(checker, node);
        if (!found)
            ts.forEachChild(node, visit);
    };
    visit(file);
    return found;
}
function bind(file) {
    const host = {
        getSourceFile: (name) => (name === file.fileName ? file : undefined),
        getDefaultLibFileName: () => "lib.d.ts",
        writeFile: () => undefined,
        getCurrentDirectory: () => "/",
        getCanonicalFileName: (name) => name,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => "\n",
        fileExists: (name) => name === file.fileName,
        readFile: () => undefined,
    };
    return ts
        .createProgram({
        rootNames: [file.fileName],
        options: { noLib: true, noResolve: true, allowJs: true, types: [] },
        host,
    })
        .getTypeChecker();
}
// Which calls load a module the way Node's require does. TypeScript's binder
// decides what each name means, whatever the name. The global `require`
// counts. So does a constant that Node's `createRequire` made from the
// script's own location, unless the script may change `createRequire`. A
// function, parameter or variable that shadows them is someone else's.
function nodeRequires(file) {
    let checker;
    let trusted;
    return (call) => {
        if (!ts.isIdentifier(call.expression))
            return false;
        checker ??= bind(file);
        const declarations = declarationsOf(checker, call.expression);
        if (declarations.length === 0)
            return call.expression.text === "require";
        if (declarations.length !== 1 || !nodeLoader(checker)(declarations[0]))
            return false;
        trusted ??= !tampered(checker, file);
        return trusted;
    };
}
// A call runs when the script loads only outside every function, callback
// and class. One inside them may never run, so it links nothing.
function runsOnLoad(node) {
    for (let parent = node.parent; parent; parent = parent.parent)
        if (ts.isFunctionLike(parent) || ts.isClassLike(parent))
            return false;
    return true;
}
function moduleSpecifier(node, isNodeRequire) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
        return typeOnly(node) ? undefined : literal(node.moduleSpecifier);
    if (ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference))
        return node.isTypeOnly
            ? undefined
            : literal(node.moduleReference.expression);
    if (!ts.isCallExpression(node) || !runsOnLoad(node))
        return undefined;
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword)
        return literal(node.arguments[0]);
    return isNodeRequire(node) ? literal(node.arguments[0]) : undefined;
}
// The specifiers one file loads as it runs: import, export from, and
// Node's require() and import() with a literal specifier when they run as
// the script loads. Type-only forms and a local function named `require`
// load nothing.
export function loadedSpecifiers(source, path) {
    // A fresh parse: the binder marks the tree it reads, and capture shares
    // its parsed modules.
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const isNodeRequire = nodeRequires(file);
    const specifiers = new Map();
    const visit = (node) => {
        const specifier = moduleSpecifier(node, isNodeRequire);
        if (specifier) {
            const required = ts.isCallExpression(node) && isNodeRequire(node);
            specifiers.set(`${required}:${specifier}`, {
                specifier,
                node: required,
            });
        }
        ts.forEachChild(node, visit);
    };
    visit(file);
    return [...specifiers.values()];
}
