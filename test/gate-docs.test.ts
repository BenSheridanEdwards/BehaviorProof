import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

// SAFETY: The committed package manifest defines scripts as command strings.
const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
  scripts: Record<string, string>;
};

test.each(["docs/quality-gates.md", ".agents/DEFINITION_OF_DONE.md"])(
  "%s names only scripts defined in package.json",
  (doc) => {
    const markdown = readFileSync(doc, "utf8");

    const missing: string[] = [];

    for (const match of markdown.matchAll(
      /\bpnpm[ \t]+run[ \t]+([\w:-]+(?:\.[\w:-]+)*)/g,
    )) {
      const script = match[1]!;

      if (!Object.hasOwn(scripts, script) && !missing.includes(script)) {
        missing.push(script);
      }
    }

    assert.deepEqual(
      missing,
      [],
      `${doc} names missing package.json scripts: ${missing.join(", ")}`,
    );
  },
);

test.each([
  {
    doc: "docs/quality-gates.md",
    steps: /^\| `pre-commit`.*?, then ([^|]+)/m,
  },
  {
    doc: ".agents/DEFINITION_OF_DONE.md",
    steps: /^- The git hooks.*?then runs ([^.]+)\./m,
  },
])("$doc lists pre-commit scripts in hook order", ({ doc, steps }) => {
  const hook = readFileSync(".husky/pre-commit", "utf8");

  const hookScripts = Array.from(
    hook.matchAll(/^\s*pnpm run --silent ([\w:.-]+)$/gm),
    (match) => match[1],
  );

  const documentedSteps = readFileSync(doc, "utf8").match(steps)?.[1];
  assert.ok(documentedSteps, `${doc} must list the pre-commit scripts`);

  const documentedScripts = documentedSteps
    .replaceAll("`", "")
    .trim()
    .split(/,\s*(?:and\s+)?|\s+and\s+/)
    .map((step) => (step === "format check" ? "format:check" : step));

  assert.deepEqual(documentedScripts, hookScripts);
});
