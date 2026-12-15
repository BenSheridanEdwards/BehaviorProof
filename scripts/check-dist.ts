// behaviorproof-local
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const compiler = require.resolve("typescript/bin/tsc");
const output = mkdtempSync(path.join(tmpdir(), "bp-dist-"));

function files(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(directory, entry.name);

    return entry.isDirectory() ? files(name) : [name];
  });
}

function build(directory: string): void {
  execFileSync(
    process.execPath,
    [compiler, "-p", "tsconfig.json", "--outDir", directory],
    { stdio: "inherit" },
  );
}

try {
  build(output);

  const expected = new Set(
    files(output).map((file) => path.relative(output, file)),
  );

  const actual = new Set(
    files("dist").map((file) => path.relative("dist", file)),
  );

  const errors: string[] = [];

  for (const file of new Set([...expected, ...actual])) {
    if (!expected.has(file)) errors.push(`dist/${file}: stale`);
    else if (!actual.has(file)) errors.push(`dist/${file}: missing`);
    else if (
      !readFileSync(path.join(output, file)).equals(
        readFileSync(path.join("dist", file)),
      )
    )
      errors.push(`dist/${file}: differs from build`);
  }

  const status = execFileSync(
    "git",
    ["status", "--porcelain", "--untracked-files=all", "--", "dist"],
    { encoding: "utf8" },
  );

  for (const line of status.split("\n").filter(Boolean))
    errors.push(
      `${line.slice(3)}: ${line.startsWith("??") ? "untracked" : "uncommitted"}`,
    );

  if (errors.length) {
    console.error(errors.join("\n"));
    console.error(
      "Run pnpm run build, then commit or delete the listed files under dist/.",
    );
    process.exitCode = 1;
  } else build("dist");
} finally {
  rmSync(output, { recursive: true, force: true });
}
