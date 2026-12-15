import { count } from "./english.js";
import { fileList } from "./markdown.js";

export function codeKind(
  path: string,
): "app" | "unit-test" | "build" | "script" {
  const name = path.split("/").at(-1) ?? path;
  const e2e = /(?:^|\/)(?:e2e|[^/]*UITests)(?:\/|$)/i.test(path);

  if (
    !e2e &&
    (/(?:^|\/)(?:tests?|[^/]*Tests)\//.test(path) ||
      /(?:Tests\.swift$|^test_.*\.py$|_test\.|\.test\.|\.spec\.)/.test(name))
  )
    return "unit-test";

  if (
    /(?:^|\/)[^/]+\.xcodeproj\//.test(path) ||
    /^(?:project\.yml|package\.json|(?:pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|bun\.lockb?|poetry\.lock|uv\.lock|Cargo\.lock)|Package\.(?:swift|resolved)|pyproject\.toml|Podfile.*|Gemfile.*|tsconfig.*\.json|.*\.config\.(?:js|cjs|mjs|ts)|Makefile|Dockerfile)$/.test(
      name,
    )
  )
    return "build";

  if (/(?:^|\/)scripts\//.test(path) || name.endsWith(".sh")) return "script";

  return "app";
}

export function otherCodeLine(paths: string[]): string[] {
  const units = paths.filter((path) => codeKind(path) === "unit-test");
  const builds = paths.filter((path) => codeKind(path) === "build");
  const scripts = paths.filter((path) => codeKind(path) === "script");

  const parts = [
    ...(units.length
      ? [
          `${count(units.length, "unit-test file")} (BehaviorProof reads only E2E tests)`,
        ]
      : []),
    ...(builds.length ? [fileList(builds)] : []),
    ...(scripts.length ? [count(scripts.length, "script")] : []),
  ];

  return parts.length ? [`- Also changed: ${parts.join(", ")}`] : [];
}
