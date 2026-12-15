// behaviorproof-kit
// Checks the agent-facing map. AGENTS.md is loaded on every turn, so it has a
// budget, and a pointer to a file that does not exist is worse than none.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const AGENTS_LINE_BUDGET = 60;
const CLAUDE_CURATED_LINE_BUDGET = 10;
const GITNEXUS_MARKER = "<!-- gitnexus:start -->";

const failures: string[] = [];

function isIgnoredByGit(target: string): boolean {
  try {
    execFileSync("git", ["check-ignore", "-q", target], { stdio: "ignore" });

    return true;
  } catch {
    return false;
  }
}

// A repository path is a backticked token with a directory component. Every
// doc names paths from the repository root. Bare file names such as
// `report.json` may be generated output, so they are not checked.
function pathsNamedIn(markdown: string): string[] {
  const tokens = [...markdown.matchAll(/`([^`\s]+)`/g)].map((m) => m[1]!);

  return tokens.filter(
    (token) =>
      /^[\w.@-][\w.@/-]*$/.test(token) &&
      token.includes("/") &&
      !token.startsWith("/"),
  );
}

function checkPathsExist(file: string): void {
  for (const named of new Set(pathsNamedIn(readFileSync(file, "utf8")))) {
    const target = path.resolve(named);

    if (existsSync(target) || isIgnoredByGit(named)) continue;
    failures.push(`${file} names ${named}, which does not exist`);
  }
}

// AGENTS.md: budget, pointers, and a trigger for every pointer row.
const agents = readFileSync("AGENTS.md", "utf8");
const agentsLines = agents.split("\n").length;

if (agentsLines > AGENTS_LINE_BUDGET)
  failures.push(
    `AGENTS.md is ${agentsLines} lines; the budget is ${AGENTS_LINE_BUDGET}`,
  );

checkPathsExist("AGENTS.md");

for (const row of agents.split("\n").filter((line) => /^\|/.test(line))) {
  const cells = row
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());

  if (
    cells.length !== 2 ||
    /^-+$/.test(cells[0]!) ||
    cells[0] === "Before you..."
  )
    continue;

  if (!cells[0]) failures.push(`AGENTS.md pointer row has no trigger: ${row}`);

  if (!/`[^`]+`/.test(cells[1]!))
    failures.push(`AGENTS.md pointer row names no file: ${row}`);
}

// CLAUDE.md, when a machine has one: a thin adapter above the generated
// GitNexus block. It is local, so the public tree has none.
let curatedLines = 0;

if (existsSync("CLAUDE.md")) {
  const claude = readFileSync("CLAUDE.md", "utf8");

  const curated = claude.includes(GITNEXUS_MARKER)
    ? claude.slice(0, claude.indexOf(GITNEXUS_MARKER))
    : claude;

  curatedLines = curated.split("\n").filter((line) => line.trim()).length;

  if (curatedLines > CLAUDE_CURATED_LINE_BUDGET)
    failures.push(
      `CLAUDE.md has ${curatedLines} curated lines; the budget is ${CLAUDE_CURATED_LINE_BUDGET}`,
    );

  if (!/AGENTS\.md/.test(curated))
    failures.push("CLAUDE.md does not point at AGENTS.md");

  checkPathsExist("CLAUDE.md");
}

// Every .agents file: named paths exist.
for (const file of [
  ".agents/NORTH_STAR.md",
  ".agents/CONTEXT.md",
  ".agents/CONVENTIONS.md",
  ".agents/ARCHITECTURE.md",
  ".agents/DEFINITION_OF_DONE.md",
  ".agents/domain.md",
  ".agents/examples/README.md",
])
  checkPathsExist(file);

// Definition of Done: every npm or pnpm script it names exists.
// SAFETY: this repository's checked-in package.json defines string-valued scripts.
const scripts = Object.keys(
  (
    JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    }
  ).scripts,
);

const dod = readFileSync(".agents/DEFINITION_OF_DONE.md", "utf8");

for (const [, manager, script] of dod.matchAll(/`(npm|pnpm) run ([\w:-]+)`/g))
  if (!scripts.includes(script!))
    failures.push(
      `DEFINITION_OF_DONE.md names ${manager} run ${script}, which is not a script`,
    );

if (failures.length > 0) {
  for (const failure of failures) console.error(`agents:check: ${failure}`);
  process.exit(1);
}

console.log(
  `agents:check: AGENTS.md ${agentsLines}/${AGENTS_LINE_BUDGET} lines, CLAUDE.md ${curatedLines}/${CLAUDE_CURATED_LINE_BUDGET} curated lines, every named path exists.`,
);
