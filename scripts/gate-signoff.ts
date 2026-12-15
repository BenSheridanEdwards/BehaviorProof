// behaviorproof-local
// Main's copy judges each PR. No PR code runs.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** The commit status owned by this gate. */
export const STATUS_CONTEXT = "gate-signoff";

/** Find the gate's comment by this marker. */
export const COMMENT_MARKER = "<!-- gate-signoff -->";

/** Only the gate bot's records count. */
export const GATE_AUTHOR = "github-actions[bot]";

/** Ben signs off changes to gates. */
export const APPROVER = "BenSheridanEdwards";

type FileChange = { path: string; before: string | null; after: string | null };

type Problem = { path: string; area: string; reason: string };

type GateEvent =
  | { kind: "pull" }
  | {
      kind: "comment";
      sender: { login: string; type: string };
      from: string | null;
      to: string;
      at: string;
    };

type Status = { state: "success" | "failure"; description: string };

type Plan = { commentBody: string | null; status: Status | null };

function inert(text: string): string {
  return `\`${text
    .replaceAll("`", "'")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .replace(/[\\|]/g, "\\$&")}\``;
}

function text(change: FileChange): string[] {
  if (change.before === null) return ["adds a file"];

  if (change.after === null) return ["deletes the file"];
  const before = new Set(change.before.split("\n"));
  const after = new Set(change.after.split("\n"));
  const added = [...after].filter((line) => !before.has(line)).join("\n");

  const patterns: [RegExp, string][] = [
    [/continue-on-error:/, "continue-on-error"],
    [/\|\|\s*true\b/, "|| true"],
    [/\|\|\s*:(?=\s|;|$)/m, "|| :"],
    [/\|\|\s*exit\s+0\b/, "|| exit 0"],
    [/\bset\b[^\n;]*(?:\s\+[a-z]*e|\+o\s+errexit)/, "set +e"],
    [/--no-verify\b/, "--no-verify"],
  ];

  const reasons = patterns.flatMap(([pattern, label]) =>
    pattern.test(added) ? [`adds ${inert(label)}`] : [],
  );

  const removed = [...before].filter((line) => !after.has(line)).length;

  if (removed) reasons.push(`removes ${removed} lines`);

  return reasons.length ? reasons : ["edits the file"];
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

type Rule = string | [string, ...Json[]];

type Config = {
  scripts?: Record<string, string>;
  rules?: Record<string, Rule>;
  categories?: Record<string, Rule>;
  ignorePatterns?: string[];
  [key: string]: Json | undefined;
};

function parse(text: string | null): Config {
  const keepStrings = (_match: string, string: string | undefined) =>
    string ?? "";

  const clean = (text ?? "{}")
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, keepStrings)
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, keepStrings);

  // SAFETY: Only config fields are read; parse and ranking failures ask for sign-off.
  return JSON.parse(clean) as Config;
}

const level = (rule: Rule | undefined) =>
  String(Array.isArray(rule) ? rule[0] : rule);

const options = (rule: Rule) =>
  JSON.stringify(Array.isArray(rule) ? rule.slice(1) : []);

function rank(rule: Rule | undefined, fallback: number): number {
  const levels = { off: 0, allow: 0, warn: 1, error: 2, deny: 2 };

  return new Map(Object.entries(levels)).get(level(rule)) ?? fallback;
}

function oxlint(before: Config, after: Config): string[] {
  const reasons: string[] = [];

  for (const group of ["rules", "categories"] as const) {
    for (const [key, old] of Object.entries(before[group] ?? {})) {
      const next = after[group]?.[key];

      if (next === undefined && rank(old, 2) > 0)
        reasons.push(`removes rule ${inert(key)}`);
      else if (next !== undefined && rank(next, -1) < rank(old, 2))
        reasons.push(
          `lowers ${inert(key)} from ${inert(level(old))} to ${inert(level(next))}`,
        );
      else if (
        next !== undefined &&
        rank(next, -1) === rank(old, 2) &&
        options(old) !== options(next)
      )
        reasons.push(`changes the options of ${inert(key)}`);
    }
  }

  for (const entry of after.ignorePatterns ?? []) {
    if (!before.ignorePatterns?.includes(entry))
      reasons.push(`adds ${inert(entry)} to ignorePatterns`);
  }

  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (
      !["$schema", "rules", "categories", "ignorePatterns"].includes(key) &&
      JSON.stringify(before[key]) !== JSON.stringify(after[key])
    )
      reasons.push(`changes ${inert(key)}`);
  }

  return reasons;
}

function judgeJson(change: FileChange): string[] {
  try {
    if (change.after === null) throw new Error("File deleted");

    const before = parse(change.before);
    const after = parse(change.after);

    if (change.path !== "package.json") return oxlint(before, after);

    return Object.entries(before.scripts ?? {}).flatMap(([name, value]) =>
      after.scripts?.[name] === value
        ? []
        : [
            `${after.scripts?.[name] === undefined ? "removes" : "changes"} script ${inert(name)}`,
          ],
    );
  } catch {
    return ["is not valid JSON, so the gate cannot rank it"];
  }
}

function guard(
  area: string,
  path: RegExp,
  judge: "text" | "oxlint" | "scripts" = "text",
) {
  return { area, paths: [path], judge };
}

/** The first matching guard judges the file. */
export const GUARDS = [
  guard(
    "Gate sign-off",
    /^(scripts\/gate-signoff\.ts|test\/gate-signoff\.test\.ts|\.github\/workflows\/gate-signoff\.yml)$/,
  ),
  guard("Oxlint config", /^\.oxlintrc(\.advisory)?\.json$/, "oxlint"),
  guard("Package scripts", /^package\.json$/, "scripts"),
  guard("Vendored lint rules", /^tools\/oxlint\//),
  guard("CI workflows", /^\.github\/workflows\//),
  guard(
    "Git hooks",
    /^(\.husky\/|scripts\/block-gate-bypass\.sh$|test\/block-gate-bypass\.test\.ts$|\.claude\/hooks\/|\.claude\/settings\.json$)/,
  ),
  guard(
    "Gate scripts",
    /^scripts\/(check-[^/]+\.ts|validate-pr-body\.ts|require-[^/]+\.sh)$/,
  ),
  guard(
    "Lint, format and type config",
    /^(eslint\.config\.js|commitlint\.config\.ts|biome\.json|tsconfig[^/]*\.json|vitest\.config\.ts)$/,
  ),
];

/** List each guarded change once, ordered by path. */
export function gateProblems(changes: FileChange[]): Problem[] {
  return changes
    .flatMap((change) => {
      const guard = GUARDS.find((entry) =>
        entry.paths.some((pattern) => pattern.test(change.path)),
      );

      if (!guard) return [];
      const reasons = guard.judge === "text" ? text(change) : judgeJson(change);

      return [...new Set(reasons)].map((reason) => ({
        path: change.path,
        area: guard.area,
        reason,
      }));
    })
    .sort((left, right) =>
      left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
    );
}

type CommentInput = { head: string; problems: Problem[]; ticked?: boolean };

/** Render the checkbox bound to this head and these changes. */
export function signoffComment(input: CommentInput): string {
  const { head, problems, ticked = false } = input;

  const rows = problems
    .slice(0, 50)
    .map(
      ({ path, area, reason }) => `| ${inert(path)} | ${area} | ${reason} |`,
    );

  if (problems.length > 50)
    rows.push(`| | | and ${problems.length - 50} more changes |`);

  return `${COMMENT_MARKER}
## Gate sign-off

This PR loosens or rewrites a gate:

| File | Area | Change |
| --- | --- | --- |
${rows.join("\n")}

@${APPROVER} signs off by ticking the box below. The tick counts for commit ${inert(head)} only. A new push clears it, and a tick from any other account is cleared.
- [${ticked ? "x" : " "}] Approve these gate changes at ${inert(head)}
`;
}

const NOTHING = "Nothing in this PR loosens a gate";

const normalise = (body: string) => body.replaceAll("\r\n", "\n").trimEnd();

type SignoffInput = {
  head: string;
  problems: Problem[];
  comment: { body: string; updatedAt?: string } | undefined;
  signedOff: boolean;
  event: GateEvent;
};

function plan(body: string | null, state: Status["state"], why: string): Plan {
  return { commentBody: body, status: { state, description: why } };
}

/** Accept only Ben's fresh tick, or keep this head's recorded sign-off. */
export function planSignoff(input: SignoffInput): Plan {
  const { head, problems, comment, signedOff, event } = input;

  if (!problems.length)
    return plan(
      comment
        ? `${COMMENT_MARKER}\n${NOTHING} now, so it needs no sign-off.\n`
        : null,
      "success",
      NOTHING,
    );
  const unticked = signoffComment({ head, problems });
  const ticked = signoffComment({ head, problems, ticked: true });
  const signed = `${APPROVER} signed off at ${head.slice(0, 7)}`;

  const isTicked = (body: string) =>
    [ticked, ticked.replace("- [x]", "- [X]")].some(
      (text) => normalise(text) === normalise(body),
    );

  if (
    event.kind === "comment" &&
    event.sender.type === "User" &&
    event.sender.login === APPROVER &&
    event.from !== null &&
    normalise(event.from) === normalise(unticked) &&
    isTicked(event.to) &&
    comment?.body === event.to &&
    comment.updatedAt === event.at
  )
    return plan(ticked, "success", signed);

  if (signedOff && comment && isTicked(comment.body))
    return { commentBody: comment.body, status: null };

  return plan(
    unticked,
    "failure",
    "Waiting for BenSheridanEdwards to tick the box in the gate comment",
  );
}

/** Include guarded paths on both sides of a rename. */
export function guardedPaths(
  files: { filename: string; previous_filename?: string }[],
): string[] {
  return [
    ...new Set(
      files.flatMap((file) =>
        [file.filename, file.previous_filename].flatMap((path) =>
          path &&
          GUARDS.some((guard) =>
            guard.paths.some((pattern) => pattern.test(path)),
          )
            ? [path]
            : [],
        ),
      ),
    ),
  ].sort();
}

function runGit(base = "origin/main", head = "HEAD") {
  const git = (...args: string[]) =>
    execFileSync("git", args, { encoding: "utf8", stdio: "pipe" });

  let mergeBase: string;

  try {
    mergeBase = git("merge-base", base, head).trim();
  } catch {
    throw new Error(`unknown ref ${base} or ${head}; run git fetch origin`);
  }

  const show = (ref: string, path: string) => {
    try {
      return git("show", `${ref}:${path}`);
    } catch {
      return null;
    }
  };

  const names = git(
    "diff",
    "--name-only",
    "--no-renames",
    "-z",
    `${mergeBase}...${head}`,
  );

  const files = names.split("\0").map((filename) => ({ filename }));

  const problems = gateProblems(
    guardedPaths(files).map((path) => ({
      path,
      before: show(mergeBase, path),
      after: show(head, path),
    })),
  );

  for (const problem of problems)
    console.log(`${problem.path}: ${problem.area}: ${problem.reason}`);

  if (!problems.length) console.log("gate-signoff: nothing loosens a gate.");
  process.exitCode = problems.length ? 1 : 0;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    if (process.argv[2] === "--git") runGit(process.argv[3], process.argv[4]);
    else throw new Error("Use --git [base] [head]");
  } catch (error) {
    console.error(
      `gate-signoff: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  }
}
