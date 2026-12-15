// Proof that a script a recording saw is a dev tool's own code, not the
// product's: Vite's client, the React plugin's refresh runtime, and the
// React plugin's inline preamble. Such a script is outside product scope,
// like node_modules. Anything this file cannot prove stays in scope, so the
// recording stays incomplete. ADR 0024; exact rules in
// docs/design/code-to-test-linking-contract.md, "Dev tool scripts".
import ts from "typescript";

/** The namespaces a Vite dev server serves its own modules from. */
export const TOOL_NAMESPACE_LIST = ["@vite/client", "@react-refresh"] as const;

export type ToolNamespace = (typeof TOOL_NAMESPACE_LIST)[number];

/** The package that ships each namespace's module. */
export const TOOL_NAMESPACES = {
  "@vite/client": "vite",
  "@react-refresh": "@vitejs/plugin-react",
} as const satisfies Record<ToolNamespace, string>;

/** What the installed tools ship, read by the caller from the install. */
export type ToolTexts = {
  // The text of each file the tool ships that it may serve at a namespace.
  files: (namespace: ToolNamespace, webRoot: string) => readonly string[];
  // Each inline script the tool injects into a page, with __BASE__ unfilled.
  inlineScripts: (webRoot: string) => readonly string[];
};

type Token = { kind: ts.SyntaxKind; text: string };

function isDocumentation(node: ts.Node): boolean {
  return (
    node.kind >= ts.SyntaxKind.FirstJSDocNode &&
    node.kind <= ts.SyntaxKind.LastJSDocNode
  );
}

// Every token the parser read, in order. Comments and whitespace are not
// tokens, so they never count as a difference.
function tokens(text: string): Token[] | undefined {
  const output = ts.transpileModule(text, {
    fileName: "tool.js",
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
  });

  if (output.diagnostics?.length) return undefined;

  const source = ts.createSourceFile(
    "tool.js",
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );

  const list: Token[] = [];

  function visit(node: ts.Node): void {
    if (isDocumentation(node)) return;
    const children = node.getChildren(source);

    if (children.length) {
      children.forEach(visit);

      return;
    }

    // An empty list, as in `[]`, is a node with no text, not a token.
    if (
      node.kind === ts.SyntaxKind.EndOfFileToken ||
      node.getStart(source) === node.end
    )
      return;
    list.push({ kind: node.kind, text: node.getText(source) });
  }

  visit(source);

  return list;
}

const PLACEHOLDER = /^__[A-Z][A-Z0-9_]*__$/;

const LITERALS = new Set([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NullKeyword,
]);

const TEMPLATE_PARTS = new Set([
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
]);

const JSON_PUNCTUATION = new Set(["{", "}", "[", "]", ",", ":", "-"]);

// A JSON value at `start`: a literal, or a balanced object or array of
// literals. It holds data, never code. Returns the index after it.
function jsonValue(list: Token[], start: number): number | undefined {
  let depth = 0;
  let index = start;

  do {
    const token = list[index];

    if (!token) return undefined;

    if (!LITERALS.has(token.kind) && !JSON_PUNCTUATION.has(token.text))
      return undefined;

    if (token.text === "{" || token.text === "[") depth++;

    if (token.text === "}" || token.text === "]") depth--;

    if (depth < 0) return undefined;
    index++;
  } while (depth > 0);

  return index;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A template or string part that names a placeholder, as `__README_URL__`
// does, may hold any plain text there, but nothing that could end the
// literal or start a substitution.
function filledPart(tool: Token, served: Token): boolean {
  if (tool.kind !== served.kind || !TEMPLATE_PARTS.has(tool.kind)) return false;

  const parts = tool.text.split(/__[A-Z][A-Z0-9_]*__/);

  if (parts.length < 2) return false;

  return new RegExp(`^${parts.map(escape).join("[^`$\\\\'\"\\n]*")}$`).test(
    served.text,
  );
}

// Vite rewrites a module specifier to the URL it serves the module from.
function rewrittenSpecifier(tool: Token[], i: number, served: Token): boolean {
  const before = tool[i - 1]?.text;

  return (
    tool[i]!.kind === ts.SyntaxKind.StringLiteral &&
    served.kind === ts.SyntaxKind.StringLiteral &&
    (before === "from" || before === "import")
  );
}

// Vite's import analysis prepends this one import of its own client.
const INJECT_QUERY_IMPORT = [
  "import",
  "{",
  "injectQuery",
  "as",
  "__vite__injectQuery",
  "}",
  "from",
];

// The one module it may name: Vite's own client, as stock Vite 6, 7 and 8
// serve it under the default base on macOS and Linux. Any other module,
// such as an app file, could hand the wrapper app code.
const VITE_CLIENT = '"/@vite/client"';

function skipInjectQueryImport(served: Token[]): number {
  if (!INJECT_QUERY_IMPORT.every((text, i) => served[i]?.text === text))
    return 0;

  const at = INJECT_QUERY_IMPORT.length;

  if (
    served[at]?.kind !== ts.SyntaxKind.StringLiteral ||
    served[at].text !== VITE_CLIENT
  )
    return 0;

  return served[at + 1]?.text === ";" ? at + 2 : at + 1;
}

const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);

// Where the walk stands: i in the tool's tokens, j in the served tokens,
// the bracket depth in the tool, the depth at which the one open
// `__vite__injectQuery(` wrapper closes, and whether Vite's own client
// supplied that function.
type Walk = {
  t: Token[];
  s: Token[];
  i: number;
  j: number;
  depth: number;
  wraps: number[];
  injected: boolean;
};

// The end of a wrapped dynamic-import argument: `, 'import')`, just before
// that import's own closing parenthesis.
function closesWrap(w: Walk): boolean {
  const { s, j } = w;

  if (
    w.wraps.at(-1) !== w.depth ||
    w.t[w.i]!.text !== ")" ||
    s[j]?.text !== "," ||
    !["'import'", '"import"'].includes(s[j + 1]?.text ?? "") ||
    s[j + 2]?.text !== ")"
  )
    return false;

  w.wraps.pop();
  w.j += 3;

  return true;
}

function sameToken(w: Walk): boolean {
  const a = w.t[w.i]!;
  const b = w.s[w.j]!;

  if (a.kind !== b.kind || a.text !== b.text) return false;

  if (OPENERS.has(a.text)) w.depth++;

  if (CLOSERS.has(a.text)) w.depth--;
  w.i++;
  w.j++;

  return true;
}

function filledPlaceholder(w: Walk): boolean {
  const a = w.t[w.i]!;

  if (a.kind !== ts.SyntaxKind.Identifier || !PLACEHOLDER.test(a.text))
    return false;
  const after = jsonValue(w.s, w.j);

  if (after === undefined) return false;
  w.i++;
  w.j = after;

  return true;
}

function changedLiteral(w: Walk): boolean {
  const b = w.s[w.j]!;

  if (!filledPart(w.t[w.i]!, b) && !rewrittenSpecifier(w.t, w.i, b))
    return false;
  w.i++;
  w.j++;

  return true;
}

// Vite wraps only a dynamic import's argument: the tool's two tokens just
// before must be `import` `(`. One wrapper at a time, and only with Vite's
// own client import in front.
function opensWrap(w: Walk): boolean {
  if (
    !w.injected ||
    w.wraps.length > 0 ||
    w.t[w.i - 2]?.kind !== ts.SyntaxKind.ImportKeyword ||
    w.t[w.i - 1]?.text !== "(" ||
    w.s[w.j]!.text !== "__vite__injectQuery" ||
    w.s[w.j + 1]?.text !== "("
  )
    return false;
  w.wraps.push(w.depth);
  w.j += 2;

  return true;
}

const EDITS = [
  closesWrap,
  sameToken,
  filledPlaceholder,
  changedLiteral,
  opensWrap,
];

/**
 * True when `served` is the tool file `tool` after only the edits a Vite dev
 * server makes: a placeholder filled with a JSON value, a placeholder in a
 * string or template filled with plain text, a module specifier rewritten
 * to a URL, and Vite's own `__vite__injectQuery` import and call wrapped
 * around a dynamic import's argument. Every other token must be equal.
 */
export function isToolText(served: string, tool: string): boolean {
  const s = tokens(served);
  const t = tokens(tool);

  if (!s || !t) return false;

  const start = skipInjectQueryImport(s);

  const w: Walk = {
    t,
    s,
    i: 0,
    j: start,
    depth: 0,
    wraps: [],
    injected: start > 0,
  };

  while (w.i < t.length) {
    if (!s[w.j] || !EDITS.some((edit) => edit(w))) return false;
  }

  return w.j === s.length && w.wraps.length === 0;
}

/**
 * True when an inline script is exactly a preamble a tool injects, with its
 * base filled in. The base is read from the script and may only be a path.
 */
export function isToolInlineScript(
  text: string,
  preambles: readonly string[],
): boolean {
  return preambles.some((preamble) => {
    const at = preamble.indexOf("__BASE__");

    if (at < 0) return text === preamble;
    const before = preamble.slice(0, at);
    const after = preamble.slice(at + "__BASE__".length);

    if (!text.startsWith(before) || !text.endsWith(after)) return false;
    const base = text.slice(before.length, text.length - after.length);

    return (
      /^\/[\w./-]*$/.test(base) && text === preamble.replace("__BASE__", base)
    );
  });
}
