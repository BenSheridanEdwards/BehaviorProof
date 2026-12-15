import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";
import { PUBLIC_WORKFLOWS, workflowFiles } from "./workflow-files.js";

// The public repository is the tracked tree minus every path .gitattributes
// marks export-ignore, which is what `git archive` writes.
function publishedFiles(): string[] {
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);

  const attributes = execFileSync(
    "git",
    ["check-attr", "-z", "--stdin", "export-ignore"],
    { encoding: "utf8", input: tracked.join("\0") },
  ).split("\0");

  const ignored = new Set<string>();

  for (let index = 0; index + 2 < attributes.length; index += 3)
    if (attributes[index + 2] === "set") ignored.add(attributes[index]!);

  return tracked.filter((file) => !ignored.has(file));
}

test("the public tree leaves out the local Claude files", () => {
  const published = publishedFiles();

  for (const file of ["CLAUDE.md", ".mcp.json", "skills-lock.json"])
    assert.ok(!published.includes(file), `${file} is published`);

  assert.deepEqual(
    published.filter((file) => file.startsWith(".claude/")),
    [],
  );

  // `git archive` would otherwise still write an empty `.claude/` folder.
  const folder = execFileSync(
    "git",
    ["check-attr", "export-ignore", "--", ".claude"],
    { encoding: "utf8" },
  );

  assert.match(folder, /: export-ignore: set$/m);
});

test("the public tree leaves out working notes and most proof records", () => {
  const published = publishedFiles();

  assert.ok(!published.includes("tasks.md"), "tasks.md is published");
  assert.deepEqual(
    published.filter((file) => file.startsWith("docs/plans/")),
    [],
  );

  // A proof folder is private unless .gitattributes names it, so a new one
  // stays out until someone decides it belongs in the public tree.
  const proof = new Set(
    published
      .filter((file) => file.startsWith("docs/proof/"))
      .map((file) => file.split("/")[2]),
  );

  assert.deepEqual([...proof].sort(), [
    "demo-report",
    "dogfood",
    "fixture",
    "spec-layer",
    "unittest-round12.png",
  ]);
});

test("no public Markdown file links to a file left out of the public tree", () => {
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);

  const published = publishedFiles();
  const shown = new Set(published);
  const broken: string[] = [];

  for (const file of published.filter((name) => name.endsWith(".md"))) {
    const text = readFileSync(file, "utf8");

    const links = [
      ...text.matchAll(/\]\(([^)\s#]+)/g),
      ...text.matchAll(/(?:src|href)="([^"#]+)"/g),
    ];

    for (const [, link] of links) {
      if (!link || /^[a-z]+:/i.test(link)) continue;

      const target = path.posix.normalize(
        path.posix.join(path.posix.dirname(file), link),
      );

      const inside = tracked.filter(
        (name) => name === target || name.startsWith(`${target}/`),
      );

      if (inside.length > 0 && !inside.some((name) => shown.has(name)))
        broken.push(`${file} links to ${link}`);
    }
  }

  assert.deepEqual(broken, []);
});

// The private repository keeps a list of names that must never be published:
// its owner's other projects and internal names. The list is itself private,
// so the public repository has no copy and skips the search below.
const PRIVATE_NAMES = ".private-names";

test("the private-name list stays out of the public tree", () => {
  assert.ok(
    !publishedFiles().includes(PRIVATE_NAMES),
    `${PRIVATE_NAMES} is published`,
  );

  assert.match(
    execFileSync("git", ["check-attr", "export-ignore", "--", PRIVATE_NAMES], {
      encoding: "utf8",
    }),
    /: export-ignore: set$/m,
  );
});

test("no public file names a private project or an internal name", (t) => {
  if (!existsSync(PRIVATE_NAMES)) {
    t.skip(
      `${PRIVATE_NAMES} is not here; only the private repository has the list`,
    );

    return;
  }

  const patterns = readFileSync(PRIVATE_NAMES, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => new RegExp(line, "iu"));

  assert.ok(patterns.length > 0, `${PRIVATE_NAMES} lists no names`);

  const found: string[] = [];

  const search = (place: string, text: string) => {
    for (const pattern of patterns) {
      const match = pattern.exec(text);

      if (match) found.push(`${place}: "${match[0]}"`);
    }
  };

  for (const file of publishedFiles()) {
    search(`${file} (file name)`, file);

    const bytes = readFileSync(file);

    // Like git, treat a file with a NUL byte as binary and check only its name.
    if (bytes.includes(0)) continue;

    bytes
      .toString("utf8")
      .split("\n")
      .forEach((line, index) => search(`${file}:${index + 1}`, line));
  }

  assert.deepEqual(
    found,
    [],
    `private names in the public tree:\n${found.join("\n")}`,
  );
});

test("the public tree includes the root code of conduct", () => {
  assert.ok(
    publishedFiles().includes("CODE_OF_CONDUCT.md"),
    "CODE_OF_CONDUCT.md is missing from the public tree",
  );
});

test("AGENTS.md is the only agent file in the root of the public tree", () => {
  const published = publishedFiles();
  const root = published.filter((file) => !file.includes("/"));

  assert.ok(root.includes("AGENTS.md"));

  for (const file of root)
    assert.doesNotMatch(
      file,
      /^(CLAUDE|GEMINI|coding_standards|CODING_STANDARDS)\.md$/i,
    );

  assert.ok(published.includes(".agents/CODING_STANDARDS.md"));
});

test("every AGENTS.md pointer row links into the files it names", () => {
  const rows = readFileSync("AGENTS.md", "utf8")
    .split("\n")
    .filter(
      (line) => line.startsWith("|") && !/^\|\s*(-|Before you)/.test(line),
    );

  assert.ok(rows.length >= 8, `found only ${rows.length} pointer rows`);

  for (const row of rows) {
    const target = row.split("|")[2] ?? "";

    // A git-ignored folder such as `.scratch/` is not in the tree to link to.
    const named = [...target.matchAll(/`([^`]+)`/g)].flatMap(([, name]) =>
      name?.startsWith(".scratch") ? [] : [name],
    );

    const linked = [...target.matchAll(/\[`([^`]+)`\]\(([^)]+)\)/g)];

    if (named.length === 0) continue;

    assert.equal(linked.length, named.length, `unlinked path in ${row}`);

    for (const [, label, href] of linked) assert.equal(href, label, row);
  }
});

test("agents:check passes on the public tree", (t) => {
  const dir = tempDir(t, "behaviorproof-public-tree-");

  for (const file of publishedFiles()) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    cpSync(file, path.join(dir, file));
  }

  assert.equal(existsSync(path.join(dir, "CLAUDE.md")), false);
  execFileSync("git", ["init", "-q"], { cwd: dir });

  const output = execFileSync(
    path.resolve("node_modules/.bin/tsx"),
    ["scripts/check-agents.ts"],
    { cwd: dir, encoding: "utf8" },
  );

  assert.match(output, /every named path exists/);
});

// --- The public repository's workflows ---
// The private repository's own workflows run on the maintainer's runners and
// stay out of the export. In the public repository a job on a self-hosted
// runner would wait for ever, or, with a runner attached, let anyone start a
// job on the maintainer's machines.
const PUBLIC_REPOSITORY = "BenSheridanEdwards/BehaviorProof";

function publishedWorkflows(): { name: string; yaml: string }[] {
  return publishedFiles()
    .filter((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file))
    .map((name) => ({ name, yaml: readFileSync(name, "utf8") }));
}

type Job = { job: string; keys: Map<string, string> };

// The top-level entries of a flow mapping such as `{ a: 1, b: [ { c: 2 } ] }`,
// split at the commas outside brackets and quotes.
function flowEntries(text: string): Map<string, string> {
  const inner = text.trim().replace(/^\{/, "").replace(/\}$/, "");
  const entries: string[] = [];
  let depth = 0;
  let quote = "";
  let current = "";

  for (const char of inner) {
    if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") depth -= 1;
    else if (char === "," && depth === 0) {
      entries.push(current);
      current = "";
      continue;
    }

    current += char;
  }

  entries.push(current);

  return new Map(
    entries.flatMap((entry) => {
      const match = /^\s*([\w-]+)\s*:\s*([\s\S]*?)\s*$/.exec(entry);

      return match ? [[match[1]!, unquote(match[2]!)] as const] : [];
    }),
  );
}

const unquote = (value: string) =>
  /^(["']).*\1$/s.test(value) ? value.slice(1, -1) : value;

// Each job and its own keys, read the same way whether the job is written in
// block style (`  verify:` then four-space keys) or flow style
// (`  verify: { runs-on: ..., steps: [...] }`).
function jobsOf(yaml: string): Job[] {
  const jobs = yaml.split(/^jobs:[^\S\n]*\n/m)[1]?.split(/^\S/m)[0] ?? "";

  return [...jobs.matchAll(/^ {2}([\w-]+):(.*)\n((?:(?: {3,}.*)?\n)*)/gm)].map(
    ([, job, rest, body]) => {
      if (rest!.trim().startsWith("{"))
        return { job: job!, keys: flowEntries(`${rest} ${body}`) };

      return {
        job: job!,
        keys: new Map(
          [...body!.matchAll(/^ {4}([\w-]+):[^\S\n]*(.*)$/gm)].map(
            ([, key, value]) => [key!, unquote(value!.trim())],
          ),
        ),
      };
    },
  );
}

test("the public tree has exactly the two public workflows", () => {
  assert.deepEqual(
    publishedWorkflows().map(({ name }) => name),
    [".github/workflows/public-ci.yml", ".github/workflows/public-release.yml"],
  );
  assert.ok(!publishedFiles().includes(".github/actionlint.yaml"));
});

// The text files of the public tree, line by line. Like git, a file with a
// NUL byte is binary and has no lines here.
function publishedLines(): { place: string; file: string; line: string }[] {
  return publishedFiles().flatMap((file) => {
    const bytes = readFileSync(file);

    if (bytes.includes(0)) return [];

    return bytes
      .toString("utf8")
      .split("\n")
      .map((line, index) => ({ place: `${file}:${index + 1}`, file, line }));
  });
}

// `self-hosted` is the label every self-hosted runner has. The private
// repository's own labels are in its actionlint config, which the export
// leaves out, so the public copy checks `self-hosted` only.
function privateRunnerLabels(): string[] {
  const config = ".github/actionlint.yaml";

  if (!existsSync(config)) return ["self-hosted"];

  const labels = [
    ...readFileSync(config, "utf8").matchAll(/^ {4}- ([\w-]+)$/gm),
  ].map(([, label]) => label!);

  assert.ok(labels.length > 0, `${config} lists no runner labels`);

  return ["self-hosted", ...labels];
}

// The tests that keep these names out name them to search for them.
const NAMES_RUNNER_LABELS_TO_FORBID = [
  "test/public-tree.test.ts",
  "test/quality-gates-doc.test.ts",
];

test("no file in the public tree names a private runner label", () => {
  const labels = privateRunnerLabels();

  const found = publishedLines()
    .filter(({ file }) => !NAMES_RUNNER_LABELS_TO_FORBID.includes(file))
    .flatMap(({ place, line }) =>
      labels
        .filter((label) => new RegExp(`\\b${label}\\b`, "i").test(line))
        .map((label) => `${place}: ${label}`),
    );

  assert.deepEqual(found, []);
});

// Files that may name a workflow only the private repository has. Tests and
// product-e2e build their own repositories and use the names as data; the
// templates in example/ name the copies a user puts in their own
// .github/workflows/; a superseded ADR says what was true then. Each entry
// must still need its place, so a fixed file comes off the list.
const MAY_NAME_PRIVATE_WORKFLOWS = {
  dirs: ["test/", "product-e2e/", "example/"],
  files: [".agents/adr/0015-one-toolchain-standard.md"],
};

// A name of a workflow only the private repository has, written as a path
// under .github/workflows/, or bare when no public file has that name.
function privateWorkflowMention(names: string[]): RegExp | undefined {
  const published = new Set(
    publishedFiles().map((file) => path.basename(file)),
  );

  const escape = (name: string) => name.replace(/[.-]/g, "\\$&");

  const forms = names.flatMap((name) => [
    `\\.github/workflows/${escape(name)}`,
    ...(published.has(name) ? [] : [`(?<![\\w./-])${escape(name)}\\b`]),
  ]);

  return forms.length ? new RegExp(forms.join("|")) : undefined;
}

test("no file in the public tree names a private workflow as if it existed", (t) => {
  const names = workflowFiles()
    .map(({ name }) => name)
    .filter((name) => !PUBLIC_WORKFLOWS.includes(name));

  const mention = privateWorkflowMention(names);

  if (!mention) {
    t.skip("this copy has no private workflows to search for");

    return;
  }

  const { dirs, files } = MAY_NAME_PRIVATE_WORKFLOWS;
  const found: string[] = [];
  const needed = new Set<string>();

  for (const { place, file, line } of publishedLines()) {
    const match = mention.exec(line);

    if (!match || dirs.some((dir) => file.startsWith(dir))) continue;

    if (files.includes(file)) needed.add(file);
    else found.push(`${place}: ${match[0]}`);
  }

  assert.deepEqual(found, []);
  assert.deepEqual([...needed].sort(), [...files].sort());
});

// A package script that names a file the export leaves out would crash there,
// unless it goes through scripts/workshop-only.ts, which says the script
// belongs to the private repository and runs nothing.
test("every package script that names a tracked file names one the public tree has", () => {
  // SAFETY: the committed package manifest defines scripts as command strings.
  const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: Record<string, string>;
  };

  const tracked = new Set(
    execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0"),
  );

  const published = new Set(publishedFiles());
  const missing: string[] = [];

  for (const [name, command] of Object.entries(scripts)) {
    if (command.startsWith("node scripts/workshop-only.ts ")) continue;

    for (const token of command.split(/[\s"'=]+/))
      if (tracked.has(token) && !published.has(token))
        missing.push(`${name}: ${token}`);
  }

  assert.deepEqual(missing, []);
  assert.ok(published.has("scripts/workshop-only.ts"));
});

test("every job of every public workflow runs only in the public repository", () => {
  const unguarded: string[] = [];

  for (const { name, yaml } of publishedWorkflows()) {
    const jobs = jobsOf(yaml);
    assert.ok(jobs.length > 0, `${name} has no jobs`);

    for (const { job, keys } of jobs)
      if (keys.get("if") !== `github.repository == '${PUBLIC_REPOSITORY}'`)
        unguarded.push(`${name}: ${job}`);
  }

  assert.deepEqual(unguarded, []);
});

test("every public job runs on ubuntu-latest, or calls a public workflow that does", () => {
  const names = publishedWorkflows().map(({ name }) => name);
  const wrong: string[] = [];

  for (const { name, yaml } of publishedWorkflows()) {
    // Every runs-on anywhere in the file, in block or flow style.
    for (const [, runner] of yaml.matchAll(/runs-on:\s*([^\n,}]*)/g))
      if (unquote(runner!.trim()) !== "ubuntu-latest")
        wrong.push(`${name}: runs-on: ${runner!.trim()}`);

    for (const { job, keys } of jobsOf(yaml)) {
      if (keys.has("runs-on")) continue;
      const called = /^\.\/(\S+)$/.exec(keys.get("uses") ?? "")?.[1];

      if (!called || !names.includes(called))
        wrong.push(`${name}: ${job} has no runner`);
    }
  }

  assert.deepEqual(wrong, []);
});

test("public workflow jobs read the same in flow style as in block style", () => {
  const block = [
    "jobs:",
    "  a:",
    `    if: github.repository == '${PUBLIC_REPOSITORY}'`,
    "    runs-on: my-mac",
    "    steps:",
    "      - run: echo",
    "",
  ].join("\n");

  const flow = [
    "jobs:",
    `  a: { if: "github.repository == '${PUBLIC_REPOSITORY}'", runs-on: my-mac,`,
    "      steps: [ { run: echo } ] }",
    "  b: { runs-on: ubuntu-latest, steps: [ { run: echo } ] }",
    "",
  ].join("\n");

  const read = (yaml: string) =>
    jobsOf(yaml).map(({ job, keys }) => [
      job,
      keys.get("if"),
      keys.get("runs-on"),
    ]);

  assert.deepEqual(read(block), [
    ["a", `github.repository == '${PUBLIC_REPOSITORY}'`, "my-mac"],
  ]);
  assert.deepEqual(read(flow), [
    ["a", `github.repository == '${PUBLIC_REPOSITORY}'`, "my-mac"],
    ["b", undefined, "ubuntu-latest"],
  ]);
});

test("no public workflow uses pull_request_target", () => {
  assert.deepEqual(
    publishedWorkflows()
      .filter(({ yaml }) => /pull_request_target/.test(yaml))
      .map(({ name }) => name),
    [],
  );
});
