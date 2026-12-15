// behaviorproof-local
// Runs a script that belongs to the private repository this one is exported
// from. The public export leaves that script out, so there this says so in
// one line, runs nothing, and exits 0. The private repository keeps
// .private-names, which the export also leaves out; there a missing script is
// an error, never a quiet pass.
// Run: node scripts/workshop-only.ts <script> [arguments...]
// The script path is read from this repository's root, wherever you run it.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [script, ...args] = process.argv.slice(2);
const name = process.env.npm_lifecycle_event ?? script;

if (!script) {
  console.error("workshop-only: name the script to run.");
  process.exitCode = 1;
} else if (existsSync(path.join(root, script))) {
  const run = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    stdio: "inherit",
  });

  process.exitCode = run.status ?? 1;
} else if (existsSync(path.join(root, ".private-names"))) {
  console.error(
    `${name}: ${script} is missing from the private repository. Restore it, or change package.json to name the script that replaced it.`,
  );
  process.exitCode = 1;
} else {
  console.log(
    `${name}: this belongs to the private repository's CI, and this copy does not have it. Nothing was run.`,
  );
}
