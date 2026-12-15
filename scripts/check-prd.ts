// behaviorproof-local
// Checks that each PRD promise names a test that exists. Review still judges
// whether the test proves the promise.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const failures: string[] = [];
const counts = { promises: 0, proofs: 0 };
const titlesByFile = new Map<string, Set<string>>();
const proofForm = "  - Proved by [<test title>](../../test/<file>.test.ts)";

function declaredTitles(file: string): Set<string> {
  const cached = titlesByFile.get(file);

  if (cached) return cached;

  const titles = new Set<string>();

  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );

  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;

      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "describe" &&
        ["skip", "todo"].includes(callee.name.text)
      ) {
        return;
      }

      const title = node.arguments[0];

      if (
        ts.isIdentifier(callee) &&
        ["test", "it"].includes(callee.text) &&
        title &&
        (ts.isStringLiteral(title) || ts.isNoSubstitutionTemplateLiteral(title))
      ) {
        titles.add(title.text);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(source);
  titlesByFile.set(file, titles);

  return titles;
}

function checkPrd(file: string): void {
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  const heading = lines.indexOf("## Behaviours");

  const fail = (line: number, reason: string) =>
    failures.push(`${file}:${line}: ${reason}`);

  if (heading === -1) {
    fail(1, 'add a "## Behaviours" section with promises and their tests.');

    return;
  }

  let promiseLine = 0;
  let proofs = 0;

  function finishPromise(): void {
    if (promiseLine && proofs === 0) {
      fail(
        promiseLine,
        `this promise names no test. Add "${proofForm}" under it.`,
      );
    }
  }

  for (const [index, line] of lines.entries()) {
    if (index <= heading) continue;

    if (/^#{1,2}\s/.test(line)) break;

    if (line.startsWith("- ")) {
      finishPromise();
      promiseLine = index + 1;
      proofs = 0;
      counts.promises += 1;
    }

    if (!/^\s+/.test(line) || !line.includes("Proved by")) continue;

    const proof = /^ {2}- Proved by \[(.+)\]\(([^)\s<>]+)\)\s*$/.exec(line);
    const title = proof?.[1];
    const link = proof?.[2];

    if (!title || !link) {
      fail(index + 1, `cannot read this proof. Use "${proofForm}".`);

      continue;
    }

    if (!promiseLine) {
      fail(index + 1, 'put this proof under a promise starting with "- ".');

      continue;
    }

    proofs += 1;
    counts.proofs += 1;
    const testFile = path.resolve(path.dirname(file), link);

    if (
      path.dirname(testFile) !== path.resolve("test") ||
      !/^[^/]+\.test\.ts$/.test(path.basename(testFile)) ||
      !existsSync(testFile) ||
      !statSync(testFile).isFile()
    ) {
      fail(
        index + 1,
        "link to an existing file directly under test/, named <file>.test.ts.",
      );

      continue;
    }

    if (!declaredTitles(testFile).has(title)) {
      fail(
        index + 1,
        `no running test declares "${title}" in ${link}. Copy its literal test or it title.`,
      );
    }
  }

  finishPromise();

  if (!promiseLine)
    fail(
      heading + 1,
      'add a promise starting with "- " and its Proved by link.',
    );
}

const files = existsSync("docs/prd")
  ? readdirSync("docs/prd", { withFileTypes: true })
      .flatMap((entry) =>
        entry.isFile() && entry.name.endsWith(".md")
          ? [`docs/prd/${entry.name}`]
          : [],
      )
      .sort()
  : [];

for (const file of files) checkPrd(file);

if (failures.length > 0) {
  for (const failure of failures) console.error(`prd:check: ${failure}`);
  process.exit(1);
}

console.log(
  `prd:check: ${files.length} PRDs, ${counts.promises} promises, ${counts.proofs} proofs, each names a test that exists.`,
);
