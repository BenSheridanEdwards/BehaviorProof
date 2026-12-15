import assert from "node:assert/strict";
import { test } from "vitest";
import { codeKind } from "../src/code-kinds.js";

test("fixed path rules keep unit tests, build config and scripts apart", () => {
  const cases = {
    "unit-test": [
      "test/a.ts",
      "tests/a.py",
      "FooTests/a.swift",
      "FooTests.swift",
      "test_a.py",
      "a_test.go",
      "a.test.ts",
      "a.spec.js",
    ],
    build: [
      "project.yml",
      "package.json",
      "pnpm-lock.yaml",
      "package-lock.json",
      "yarn.lock",
      "bun.lockb",
      "Package.swift",
      "Package.resolved",
      "App.xcodeproj/project.pbxproj",
      "pyproject.toml",
      "Podfile.lock",
      "Gemfile",
      "tsconfig.app.json",
      "vite.config.ts",
      "Makefile",
      "Dockerfile",
    ],
    script: ["scripts/check.ts", "tools/check.sh"],
    app: [
      "src/clock.ts",
      "src/app.swift",
      "e2e/a.spec.ts",
      "AppUITests/a.swift",
      "tests/e2e/test_a.py",
    ],
  };

  for (const [kind, paths] of Object.entries(cases))
    for (const path of paths) assert.equal(codeKind(path), kind, path);
});
