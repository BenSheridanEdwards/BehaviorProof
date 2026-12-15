import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { test } from "vitest";
import config from "../vitest.config.js";
import { SHARDS, shardOf } from "./github-e2e-shard.js";

const SLOW_FILE = "test/github-e2e.test.ts";

test("the slow GitHub file runs as four projects that split its tests between them", () => {
  // SAFETY: vitest.config.ts below is this repository's own literal config.
  const projects = (config.test?.projects ?? []) as {
    test: {
      name: string;
      include: string[];
      exclude?: string[];
      env?: Record<string, string>;
    };
  }[];

  assert.deepEqual(
    projects.find((project) => project.test.name === "unit")?.test.exclude,
    [SLOW_FILE],
  );

  const shards = projects
    .filter((project) => project.test.include.includes(SLOW_FILE))
    .map((project) => project.test.env?.GITHUB_E2E_SHARD);

  assert.deepEqual(shards.sort(), [...SHARDS]);

  const titles = [
    ...readFileSync(SLOW_FILE, "utf8").matchAll(
      /^\s*test\(\s*[`"](.+?)[`"],/gm,
    ),
  ].map((match) => match[1] ?? "");

  assert.ok(titles.length > 50);

  const counts = new Map(
    SHARDS.map((shard) => [
      shard,
      titles.filter((title) => shardOf(title) === shard).length,
    ]),
  );

  assert.ok(
    [...counts.values()].every((count) => count > 0),
    "each shard owns at least one test",
  );
});

test("no test caps a child process with a hard timeout", () => {
  const hits: string[] = [];

  const names = new Set([
    "execFileSync",
    "execFile",
    "execSync",
    "exec",
    "spawnSync",
    "spawn",
    "fork",
  ]);

  for (const entry of readdirSync("test", {
    recursive: true,
    encoding: "utf8",
  })) {
    if (!entry.endsWith(".ts")) continue;
    const file = `test/${entry}`;

    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );

    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;

        const name = ts.isIdentifier(callee)
          ? callee.text
          : ts.isPropertyAccessExpression(callee)
            ? callee.name.text
            : "";

        if (names.has(name)) {
          for (const argument of node.arguments) {
            if (!ts.isObjectLiteralExpression(argument)) continue;

            for (const property of argument.properties) {
              const key = property.name;

              if (
                key &&
                (ts.isIdentifier(key) || ts.isStringLiteral(key)) &&
                key.text === "timeout"
              ) {
                hits.push(
                  `${file}:${source.getLineAndCharacterOfPosition(property.getStart(source)).line + 1}`,
                );
              }
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(source);
  }

  assert.deepEqual(hits, []);
});
