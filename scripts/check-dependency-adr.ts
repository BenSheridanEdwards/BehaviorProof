// behaviorproof-local
// Each new dependency needs an ADR that names it.
import { git, mergeBaseWith, show } from "./git.js";
import { z } from "zod";

const fields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

const packages = z.record(z.string(), z.string()).optional();

const manifestSchema = z.object({
  dependencies: packages,
  devDependencies: packages,
  optionalDependencies: packages,
  peerDependencies: packages,
});

const base = process.argv[2] ?? "origin/main";

function fail(message: string): never {
  console.error(`deps:check: ${message}`);
  process.exit(1);
}

function readManifest(ref: string) {
  const content = show(ref, "package.json");

  if (content === undefined) {
    if (ref === "HEAD") fail("HEAD has no committed package.json.");

    return manifestSchema.parse({});
  }

  try {
    return manifestSchema.parse(JSON.parse(content));
  } catch {
    return fail(
      `${ref}:package.json must contain valid JSON with string dependency specs.`,
    );
  }
}

function mergeBase(): string {
  return (
    mergeBaseWith(base) ??
    fail(
      `cannot find the merge base with ${base}. Run git fetch origin (CI: fetch-depth: 0).`,
    )
  );
}

const merge = mergeBase();
const head = readManifest("HEAD");
const previous = readManifest(merge);

if (/^packages:/m.test(show("HEAD", "pnpm-workspace.yaml") ?? "")) {
  fail(
    "this check reads only the root package.json; teach it the workspace packages first.",
  );
}

const runtime = new Set(
  fields
    .filter((field) => field !== "devDependencies")
    .flatMap((field) => Object.keys(head[field] ?? {})),
);

if (runtime.size > 2) {
  fail(
    `${[...runtime].sort().join(", ")}: .agents/CONVENTIONS.md allows two runtime dependencies. Make the new one a dev dependency or change the convention in its own PR. An ADR does not lift this limit.`,
  );
}

const existing = new Set(
  fields.flatMap((field) => Object.keys(previous[field] ?? {})),
);

const added = [
  ...new Set(
    fields.flatMap((field) =>
      Object.entries(head[field] ?? {})
        .filter(([, spec]) => !spec.startsWith("workspace:"))
        .map(([name]) => name),
    ),
  ),
]
  .filter((name) => !existing.has(name))
  .sort();

const adrs = git("ls-tree", "-r", "--name-only", "HEAD", ".agents/adr")
  .trim()
  .split("\n")
  .filter((file) => /^\.agents\/adr\/\d{4}-[a-z0-9-]+\.md$/.test(file));

const texts = adrs.map((file) => git("show", `HEAD:${file}`));

const missing = added.filter(
  (name) => !texts.some((content) => content.includes(`\`${name}\``)),
);

if (missing.length > 0) {
  for (const name of missing) console.error(`deps:check: ${name}`);

  const highest = Math.max(
    0,
    ...adrs.map((file) =>
      Number(file.slice(".agents/adr/".length, ".agents/adr/".length + 4)),
    ),
  );

  const next = String(highest + 1).padStart(4, "0");
  fail(
    `add .agents/adr/${next}-<slug>.md that names each package in backticks and says why it is needed.`,
  );
}

console.log(
  `deps:check: ${added.length === 0 ? "no new dependencies" : `${added.length} new dependencies, each named by an ADR`}.`,
);
