import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readCoverageFile } from "../../src/coverage.js";
import { parseConfig } from "../../src/artifact.js";
import { extractTestFacts } from "../../src/extract.js";
import ts from "typescript";
import { evidenceSchema } from "./evidence.js";

function check(): void {
  const evidence = evidenceSchema.parse(
    JSON.parse(readFileSync("coverage/fixture/coverage.json", "utf8")),
  );
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  assert.equal(evidence.schemaVersion, 1, "schemaVersion must be 1");
  assert.equal(
    evidence.commitSha,
    git("rev-parse", "HEAD"),
    "Evidence must name HEAD",
  );
  assert.equal(
    evidence.complete,
    true,
    "The fixture recording must be complete",
  );
  assert.deepEqual(evidence.omitted, [], "The fixture must omit nothing");
  assert.deepEqual(evidence.executions, [
    { project: "chromium", shard: "1/1", reported: true },
  ]);
  const config = parseConfig(
    JSON.parse(readFileSync(".behaviorproof/config.json", "utf8")),
  );
  const facts = git("ls-files", "fixture/e2e/*.spec.ts")
    .split("\n")
    .flatMap((path) => {
      const source = readFileSync(path, "utf8");
      const parsed = ts.createSourceFile(
        path,
        source,
        ts.ScriptTarget.Latest,
        true,
      );
      assert.ok(
        parsed.statements.some(
          (node) =>
            ts.isImportDeclaration(node) &&
            ts.isStringLiteral(node.moduleSpecifier) &&
            config.playwrightImports.includes(node.moduleSpecifier.text),
        ),
        `${path} must import a configured Playwright module`,
      );
      return extractTestFacts(path, source);
    });
  assert.equal(facts.length, 8);
  assert.deepEqual(
    evidence.tests.map((t) => t.testId),
    facts.map((t) => t.id).sort(),
    "Every captured fixture test must have evidence",
  );
  const lineOf = (path: string, text: string) => {
    const line = readFileSync(path, "utf8")
      .split("\n")
      .findIndex((line) => line.includes(text));
    assert.ok(line >= 0, `${path} must contain ${text}`);
    return line + 1;
  };
  const has = (lines: [number, number][], line: number) =>
    lines.some(([start, end]) => start <= line && line <= end);
  const runners = (path: string, line: number) =>
    evidence.tests
      .filter((t) => t.files.some((f) => f.path === path && has(f.lines, line)))
      .map((t) => t.testId);
  const id = (title: string) => {
    const fact = facts.find((t) => t.title === title);
    assert.ok(fact, title);
    return fact.id;
  };
  const sessions = "fixture/app/browser/sessions.js";
  assert.deepEqual(runners(sessions, lineOf(sessions, "result.innerHTML =")), [
    id("refuses to join an expired session"),
  ]);
  const notFound = "fixture/app/not-found.mjs";
  for (const text of ["layout(", '"Error",', "<h1>Error</h1>"]) {
    assert.deepEqual(
      runners(notFound, lineOf(notFound, text)),
      [id("shows an error page for a malformed session link")],
      "STOP: another test ran the error-page renderer",
    );
  }
  const mute = "fixture/app/browser/mute.js";
  for (const text of [
    "const pressed =",
    'setAttribute("aria-pressed"',
    "textContent = pressed",
  ]) {
    const line = lineOf(mute, text);
    assert.ok(
      has(evidence.recorded.find((f) => f.path === mute)!.executable, line),
      "The mute body must be executable",
    );
    assert.deepEqual(runners(mute, line), [], "No test runs the mute body");
  }
  const server = "fixture/server.mjs";
  for (const [index, text] of readFileSync(server, "utf8")
    .split("\n")
    .entries()) {
    if (!text.startsWith("import ")) continue;
    assert.ok(
      has(evidence.shared.find((f) => f.path === server)!.lines, index + 1),
      "Server imports belong to shared",
    );
    assert.deepEqual(
      runners(server, index + 1),
      [],
      "Server imports must not belong to tests",
    );
  }
  function sorted(keys: string[]): void {
    assert.deepEqual(
      keys,
      [...new Set(keys)].sort(),
      "Lists must be sorted and unique",
    );
  }
  function merged(lines: [number, number][]): void {
    let previous = -1;
    for (const [start, end] of lines) {
      assert.ok(
        Number.isInteger(start) &&
          Number.isInteger(end) &&
          start >= 1 &&
          start <= end &&
          end <= 10_000_000,
      );
      assert.ok(start > previous + 1, "Line ranges must be sorted and merged");
      previous = end;
    }
  }
  sorted(evidence.tests.map((t) => t.testId));
  sorted(evidence.recorded.map((f) => f.path));
  evidence.recorded.forEach((f) => merged(f.executable));
  for (const files of [
    evidence.shared,
    ...evidence.tests.map((t) => t.files),
  ]) {
    sorted(files.map((f) => f.path));
    files.forEach((f) => merged(f.lines));
  }
  const trusted = readCoverageFile(
    readFileSync("coverage/fixture/coverage.json"),
    git("rev-parse", "HEAD"),
  );
  assert.ok(
    trusted.readable,
    trusted.readable
      ? ""
      : `STOP: trusted coverage reader refused the fixture: ${trusted.reason}`,
  );
  process.stdout.write(
    "Fixture coverage checks passed: 8 captured tests, complete recording, exclusive error/refusal lines, unrun mute body, shared imports, sorted and merged lists.\n",
  );
}
try {
  check();
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
