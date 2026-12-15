import { createHash } from "node:crypto";
import ts from "typescript";
export function stableTestId(path, suite, title) {
    const hash = createHash("sha256")
        .update(`${path}\0${suite.join("\0")}\0${title}`)
        .digest("hex")
        .slice(0, 12);
    return `${path}::${hash}`;
}
const SOURCE_LINE_LIMIT = 80;
// The test call as written, dedented to its first line, capped so a giant
// test cannot flood a PR comment.
export function sourceBlock(node, sourceFile) {
    const text = node.getText(sourceFile);
    const start = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const indent = " ".repeat(start.character);
    const lines = text
        .split("\n")
        .map((line, index) => index > 0 && line.startsWith(indent) ? line.slice(indent.length) : line);
    if (lines.length <= SOURCE_LINE_LIMIT)
        return lines.join("\n");
    return [
        ...lines.slice(0, SOURCE_LINE_LIMIT),
        `// … ${lines.length - SOURCE_LINE_LIMIT} more lines`,
    ].join("\n");
}
// TypeScript takes the script kind from the extension, so a generic arrow in
// a .ts file is not read as a JSX tag.
export function parse(path, source) {
    return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
}
// This program holds only the source file. Its host reads nothing from disk.
function sourceProgram(sourceFile) {
    const fileName = sourceFile.fileName;
    const host = {
        getSourceFile: (name) => (name === fileName ? sourceFile : undefined),
        fileExists: (name) => name === fileName,
        readFile: () => undefined,
        writeFile: () => { },
        getDefaultLibFileName: () => "lib.d.ts",
        getCurrentDirectory: () => "",
        getCanonicalFileName: (name) => name,
        useCaseSensitiveFileNames: () => true,
        getNewLine: () => "\n",
    };
    return ts.createProgram({
        rootNames: [fileName],
        options: { allowJs: true, noLib: true, noResolve: true },
        host,
    });
}
export function firstSyntaxError(sourceFile) {
    return ts.sortAndDeduplicateDiagnostics(sourceProgram(sourceFile).getSyntacticDiagnostics(sourceFile))[0];
}
const NODE_ASSERT_MODULES = new Set([
    "assert",
    "assert/strict",
    "node:assert",
    "node:assert/strict",
]);
// The local names a file binds to node:assert by a top-level `import` or
// `require`: the module itself, its `strict` export, or functions taken
// from it.
export function nodeAssertBindings(sourceFile) {
    return new Set(sourceFile.statements.flatMap(assertImportBindings));
}
function boundNames(name) {
    if (ts.isIdentifier(name))
        return [name.text];
    return ts.isObjectBindingPattern(name)
        ? name.elements.flatMap((element) => ts.isIdentifier(element.name) ? [element.name.text] : [])
        : [];
}
function assertImportBindings(statement) {
    if (ts.isImportEqualsDeclaration(statement) &&
        ts.isExternalModuleReference(statement.moduleReference) &&
        NODE_ASSERT_MODULES.has(assertLiteral(statement.moduleReference.expression) ?? ""))
        return [statement.name.text];
    if (ts.isVariableStatement(statement))
        return statement.declarationList.declarations.flatMap(assertRequiredNames);
    if (!ts.isImportDeclaration(statement) ||
        !NODE_ASSERT_MODULES.has(assertLiteral(statement.moduleSpecifier) ?? ""))
        return [];
    const clause = statement.importClause;
    const bound = clause?.namedBindings;
    return [
        ...(clause?.name ? [clause.name.text] : []),
        ...(bound
            ? ts.isNamespaceImport(bound)
                ? [bound.name.text]
                : bound.elements.map((element) => element.name.text)
            : []),
    ];
}
function assertRequiredNames(declaration) {
    const initializer = declaration.initializer;
    const call = initializer &&
        ts.isPropertyAccessExpression(initializer) &&
        initializer.name.text === "strict"
        ? initializer.expression
        : initializer;
    if (!call ||
        !ts.isCallExpression(call) ||
        !ts.isIdentifier(call.expression) ||
        call.expression.text !== "require" ||
        !NODE_ASSERT_MODULES.has(assertLiteral(call.arguments[0]) ?? ""))
        return [];
    return boundNames(declaration.name);
}
function assertLiteral(node) {
    return node &&
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        ? node.text
        : undefined;
}
export function isNodeAssertCall(parts, names) {
    return (names.has(parts[0]) &&
        parts.at(-1) !== "bind" &&
        (parts.length <= 2 || (parts.length === 3 && parts[1] === "strict")));
}
function moduleLiteral(node) {
    return node &&
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        ? node.text
        : undefined;
}
// Read real import and require specifiers; with dynamic, literal import()
// calls count too.
export function moduleSpecifiers(path, source, options = {}) {
    return sourceModuleSpecifiers(parse(path, source), options);
}
export function sourceModuleSpecifiers(sourceFile, options = {}) {
    const literal = options.literal ?? moduleLiteral;
    const specifiers = [];
    const visit = (node) => {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
            node.moduleSpecifier) {
            const text = options.runtime && typeOnlyImport(node)
                ? undefined
                : literal(node.moduleSpecifier);
            if (text)
                specifiers.push(text);
        }
        else if (ts.isImportEqualsDeclaration(node) &&
            ts.isExternalModuleReference(node.moduleReference)) {
            const text = literal(node.moduleReference.expression);
            if (text)
                specifiers.push(text);
        }
        else if (moduleCall(node, options.dynamic)) {
            const text = literal(node.arguments[0]);
            if (text)
                specifiers.push(text);
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return [...new Set(specifiers)];
}
export function declarationCount(scope, name) {
    let count = 0;
    const visit = (node) => {
        if (ts.isIdentifier(node) &&
            node.text === name &&
            (ts.isVariableDeclaration(node.parent) ||
                ts.isParameter(node.parent) ||
                ts.isBindingElement(node.parent) ||
                ts.isFunctionDeclaration(node.parent) ||
                ts.isClassDeclaration(node.parent) ||
                ts.isEnumDeclaration(node.parent) ||
                ts.isImportClause(node.parent) ||
                ts.isImportSpecifier(node.parent) ||
                ts.isNamespaceImport(node.parent) ||
                ts.isImportEqualsDeclaration(node.parent)) &&
            node.parent.name === node)
            count += 1;
        ts.forEachChild(node, visit);
    };
    visit(scope);
    return count;
}
export function functionBody(node) {
    if ((ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node)) &&
        node.body)
        return node.body;
    return undefined;
}
export function parses(path, source) {
    return firstSyntaxError(parse(path, source)) === undefined;
}
function typeOnlyImport(node) {
    if (ts.isExportDeclaration(node))
        return node.isTypeOnly;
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
export function resolveRelative(fromPath, specifier, resolve) {
    const fromDirectory = fromPath.split("/").slice(0, -1);
    const parts = [...fromDirectory];
    for (const part of specifier.split("/")) {
        if (part === "." || part === "")
            continue;
        if (part === "..")
            parts.pop();
        else
            parts.push(part);
    }
    return resolve(`/${parts.join("/")}`);
}
function moduleCall(node, dynamic = false) {
    return (ts.isCallExpression(node) &&
        ((ts.isIdentifier(node.expression) && node.expression.text === "require") ||
            (dynamic && node.expression.kind === ts.SyntaxKind.ImportKeyword)));
}
const runtimeImports = new WeakMap();
export function runtimeModuleSpecifiers(file) {
    let imports = runtimeImports.get(file);
    if (!imports) {
        imports = sourceModuleSpecifiers(file, { runtime: true });
        runtimeImports.set(file, imports);
    }
    return imports;
}
function playwrightImport(node, checker) {
    if (!ts.isIdentifier(node) || (node.text !== "test" && node.text !== "it"))
        return false;
    const declarations = checker.getSymbolAtLocation(node)?.declarations;
    const binding = declarations?.[0];
    if (declarations?.length !== 1 || !binding || !ts.isImportSpecifier(binding))
        return false;
    const clause = binding.parent.parent;
    const module = clause.parent.moduleSpecifier;
    return (!binding.isTypeOnly &&
        !clause.isTypeOnly &&
        (binding.propertyName ?? binding.name).text === "test" &&
        ts.isStringLiteral(module) &&
        module.text === "@playwright/test");
}
function namedCallback(node) {
    const [title, callback] = node.arguments;
    if (node.questionDotToken ||
        node.arguments.length !== 2 ||
        !title ||
        !ts.isStringLiteralLike(title) ||
        !callback ||
        !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)))
        return undefined;
    return { title, callback };
}
// Only follow direct, named Playwright declarations. A helper, condition or
// shadowed binding cannot establish that a test was registered.
export function expressionDeclarations(file) {
    let checker;
    function matches(call, methods) {
        if (!namedCallback(call))
            return false;
        const parts = [];
        let root = call.expression;
        while (ts.isPropertyAccessExpression(root) && !root.questionDotToken) {
            parts.unshift(root.name.text);
            root = root.expression;
        }
        if (!methods.has(parts.join(".")))
            return false;
        checker ??= sourceProgram(file).getTypeChecker();
        return playwrightImport(root, checker);
    }
    return (body) => {
        if (!ts.isCallExpression(body) || !matches(body, testCalls))
            return false;
        let current = body.parent.parent;
        while (ts.isCallExpression(current) && matches(current, suiteCalls)) {
            const statement = current.parent;
            if (!ts.isExpressionStatement(statement))
                return false;
            const scope = statement.parent;
            if (!ts.isBlock(scope) && !ts.isSourceFile(scope))
                return false;
            for (const sibling of scope.statements) {
                if (sibling === statement)
                    break;
                if (ts.isReturnStatement(sibling) || ts.isThrowStatement(sibling))
                    return false;
            }
            if (ts.isSourceFile(scope))
                return true;
            const owner = scope.parent;
            if (!ts.isArrowFunction(owner) && !ts.isFunctionExpression(owner))
                return false;
            current = owner.parent;
        }
        return false;
    };
}
const suiteCalls = new Set([
    "describe",
    "describe.only",
    "describe.skip",
    "describe.serial",
    "describe.parallel",
]);
const testCalls = new Set(["", "only", "skip", "fixme", "fail"]);
