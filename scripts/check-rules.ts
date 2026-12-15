// behaviorproof-local
// Checks that every written rule names what enforces it. A rule with no check
// behind it is a target, and it says so. ADR 0012.
import { existsSync, readFileSync } from "node:fs";

const REVIEW = "Checked in review";
const TARGET = "Not enforced yet";

// The checks are the backticked names right after "Enforced by", joined by
// commas or "and". Any later backticks are prose.
const ENFORCED = /Enforced by ((?:`[^`]+`(?:,? and |, )?)+)/;

const failures: string[] = [];
const counts = { enforced: 0, review: 0, target: 0 };

// SAFETY: this repository's checked-in package.json defines string-valued scripts.
const scripts = Object.keys(
  (
    JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    }
  ).scripts,
);

// A check is a package script that exists or a file that exists.
function checkExists(check: string): boolean {
  if (/^(npm|pnpm) test$/.test(check)) return scripts.includes("test");
  const script = /^(?:npm|pnpm) run ([\w:-]+)$/.exec(check)?.[1];

  if (script) return scripts.includes(script);

  return existsSync(check);
}

function checkRule(file: string, rule: string): void {
  const shown = rule.length > 72 ? `${rule.slice(0, 72)}...` : rule;

  if (rule.includes("Enforced by")) {
    const named = ENFORCED.exec(rule)?.[1];

    if (!named) {
      failures.push(`${file}: "Enforced by" names no check: ${shown}`);

      return;
    }

    for (const [, check] of named.matchAll(/`([^`]+)`/g))
      if (!checkExists(check!))
        failures.push(`${file}: ${check} is not a script or a file: ${shown}`);
    counts.enforced += 1;
  } else if (rule.includes(REVIEW)) counts.review += 1;
  else if (rule.includes(TARGET)) counts.target += 1;
  else
    failures.push(
      `${file}: this rule names no check. End it with "Enforced by \`<package script or file>\`.", "${REVIEW}." or "${TARGET}.": ${shown}`,
    );
}

// AGENTS.md: each bullet under "## Rules".
const agents = readFileSync("AGENTS.md", "utf8").split("\n");
const rulesStart = agents.indexOf("## Rules");

if (rulesStart === -1) failures.push("AGENTS.md has no ## Rules section");

for (const line of agents.slice(rulesStart + 1)) {
  if (line.startsWith("## ")) break;

  if (line.startsWith("- ")) checkRule("AGENTS.md", line.slice(2));
}

// CONVENTIONS.md: each bullet that opens with a bold rule.
for (const line of readFileSync(".agents/CONVENTIONS.md", "utf8").split("\n"))
  if (line.startsWith("- **"))
    checkRule(".agents/CONVENTIONS.md", line.slice(2));

if (failures.length > 0) {
  for (const failure of failures) console.error(`rules:check: ${failure}`);
  process.exit(1);
}

console.log(
  `rules:check: ${counts.enforced + counts.review + counts.target} rules: ${counts.enforced} enforced, ${counts.review} checked in review, ${counts.target} not enforced yet.`,
);
