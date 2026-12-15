import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  readdirSync,
  writeFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";

import {
  parseCaptureArtifact,
  parseConfig,
  readCatalogue,
} from "../src/artifact.js";
import { captureRepository, captureSuite } from "../src/capture.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import { proposedCatalogue } from "../src/proposed-catalogue.js";

const roots: string[] = [];

const names = ["capture", "report", "approve", "action"].map(
  (name) => `behaviorproof-${name}.yml`,
);

const skillNames = [
  "behaviorproof-read-record",
  "behaviorproof-write-spec-entry",
  "behaviorproof-accept-catalogue",
  "behaviorproof-declare-behaviour-change",
];

function folder() {
  const root = mkdtempSync(path.join(tmpdir(), "bp-setup-"));
  roots.push(root);

  return root;
}

function git(repo: string, ...args: string[]) {
  const result = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);

  return result.stdout;
}

function repository() {
  const repo = folder();
  git(repo, "init");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "--allow-empty",
    "-m",
    "initial",
  );

  return repo;
}

function setup(repo: string, home = folder(), input?: string) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "setup", "--cwd", repo],
    {
      encoding: "utf8",
      input,
      env: {
        ...process.env,
        OPENAI_API_KEY: "test-key-xyz",
        ANTHROPIC_API_KEY: "anthropic-test-key-xyz",
        HOME: home,
        XDG_CONFIG_HOME: home,
        TSX_DISABLE_CACHE: "1",
        PYTHONDONTWRITEBYTECODE: "1",
      },
    },
  );
}

function init(repo: string) {
  return spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "init", "--agents", "--cwd", repo],
    {
      encoding: "utf8",
      env: { ...process.env, HOME: folder(), TSX_DISABLE_CACHE: "1" },
    },
  );
}

function workflow(repo: string, name: string) {
  return readFileSync(path.join(repo, ".github/workflows", name), "utf8");
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

test("setup installs the four BehaviorProof workflows in a fresh repository, byte for byte as shipped", () => {
  const repo = repository();
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);

  for (const name of names)
    assert.equal(workflow(repo, name), readFileSync(`example/${name}`, "utf8"));
  assert.match(result.stdout, /Next:.*review/i);
});

test("a second setup run writes nothing and says every workflow is unchanged", () => {
  const repo = repository();
  assert.equal(setup(repo).status, 0);
  const before = names.map((name) => workflow(repo, name));
  const status = git(repo, "status", "--porcelain");
  const result = setup(repo);
  assert.equal(result.status, 0);
  assert.equal(git(repo, "status", "--porcelain"), status);
  assert.deepEqual(
    names.map((name) => workflow(repo, name)),
    before,
  );

  for (const name of names)
    assert.ok(result.stdout.includes(`= unchanged .github/workflows/${name}`));
});

test("setup keeps a workflow the repository has edited and says it differs", () => {
  const repo = repository();
  mkdirSync(path.join(repo, ".github/workflows"), { recursive: true });
  writeFileSync(path.join(repo, ".github/workflows", names[0]!), "edited\n");
  const result = setup(repo);
  assert.equal(result.status, 0);
  assert.equal(workflow(repo, names[0]!), "edited\n");
  assert.match(result.stdout, /~ kept.*differs from the shipped copy/);
});

test("setup writes nothing outside the repository", () => {
  const repo = repository();
  const home = folder();
  assert.equal(setup(repo, home).status, 0);
  assert.deepEqual(readdirSync(home), []);
  assert.deepEqual(
    git(repo, "ls-files", "--others", "--exclude-standard").trim().split("\n"),
    [
      ".behaviorproof/catalogue.json",
      ".behaviorproof/config.json",
      ...[
        "NORTH_STAR.md",
        "CONTEXT.md",
        "CONVENTIONS.md",
        "ARCHITECTURE.md",
        "DEFINITION_OF_DONE.md",
        "domain.md",
        "issue-tracker.md",
        "examples/README.md",
        "examples/good-test.md",
        "examples/bad-test.md",
        "examples/pr-body.md",
        "adr/README.md",
      ].map((file) => `.agents/${file}`),
      ...skillNames.map((name) => `.agents/skills/${name}/SKILL.md`),
      ...names.map((name) => `.github/workflows/${name}`),
      "AGENTS.md",
      "CLAUDE.md",
      "package.json",
      "scripts/check-agents.mjs",
    ].sort(),
  );
});

test("setup outside a git repository exits 2 and says why", () => {
  const repo = folder();
  const result = setup(repo);
  assert.equal(result.status, 2);
  assert.match(
    result.stderr,
    /setup needs a Git repository with at least one commit/,
  );
  assert.deepEqual(readdirSync(repo), []);
});

test("setup refuses a Git repository without a commit", () => {
  const repo = folder();
  git(repo, "init");
  const result = setup(repo);
  assert.equal(result.status, 2);
  assert.match(
    result.stderr,
    /setup needs a Git repository with at least one commit/,
  );
  assert.deepEqual(readdirSync(repo), [".git"]);
});

test("the installed report workflow is advisory and every job that runs node sets up node first", () => {
  const repo = repository();
  assert.equal(setup(repo).status, 0);
  assert.match(
    workflow(repo, "behaviorproof-report.yml"),
    /enforcement: advisory/,
  );

  for (const name of names) {
    const yaml = workflow(repo, name);

    for (const job of yaml.split(/\n {2}[a-z-]+:\n/).slice(1)) {
      const run = job.search(
        /uses: BenSheridanEdwards\/BehaviorProof|\n\s+(?:run:.*node|node )/,
      );

      if (run >= 0) {
        const node = job.indexOf("uses: actions/setup-node@");
        assert.ok(node >= 0 && node < run, name);
      }
    }
  }
});

test("setup from a subfolder writes the workflows at the repository root", () => {
  const repo = repository();
  const sub = path.join(repo, "sub");
  mkdirSync(sub);
  const result = setup(sub);
  assert.equal(result.status, 0, result.stderr);

  for (const name of names) {
    assert.equal(workflow(repo, name), readFileSync(`example/${name}`, "utf8"));
  }

  assert.deepEqual(readdirSync(sub), []);

  const output = result.stdout
    .split("\n")
    .filter((line) => line.startsWith("Repository: "));

  assert.deepEqual(
    output.map((line) => realpathSync(line.slice("Repository: ".length))),
    [realpathSync(repo)],
  );
});

function commitSuite(repo: string) {
  for (const [name, library] of [
    ["a", "@playwright/test"],
    ["b", "@playwright/experimental-ct-react"],
  ]) {
    writeFileSync(
      path.join(repo, `${name}.spec.ts`),
      `import { test, expect } from "${library}"; test("${name}", async ({ page }) => { await page.goto("/"); await page.getByRole("button", { name: "Open" }).click(); await expect(page.getByText("Hello")).toBeVisible(); });`,
    );
  }

  git(repo, "add", ".");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "suite",
  );
}

function commitFeature(
  repo: string,
  text = "Feature: Payment\n  Scenario: Pay\n    Given a basket\n    When I pay\n    Then payment succeeds\n",
) {
  mkdirSync(path.join(repo, "features"), { recursive: true });
  writeFileSync(path.join(repo, "features/payment.feature"), text);
  git(repo, "add", ".");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "feature",
  );
}

test("setup finds Cucumber scenarios and turns on the setting in a new config", () => {
  const repo = repository();
  commitFeature(repo);
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(
      readFileSync(path.join(repo, ".behaviorproof/config.json"), "utf8"),
    ),
    {
      playwrightImports: ["@playwright/test"],
      cucumber: true,
    },
  );
  assert.deepEqual(
    result.stdout.split("\n").filter((line) => line.includes("Cucumber")),
    ["= found Cucumber scenarios in 1 feature file"],
  );
});

test("setup keeps an existing config and says how to read the Cucumber scenarios", () => {
  const repo = repository();
  commitFeature(repo);
  mkdirSync(path.join(repo, ".behaviorproof"));
  const file = path.join(repo, ".behaviorproof/config.json");
  writeFileSync(file, "{  }\n");
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(file, "utf8"), "{  }\n");
  assert.deepEqual(
    result.stdout.split("\n").filter((line) => line.includes("Cucumber")),
    [
      '~ found Cucumber scenarios in 1 feature file; set "cucumber": true in .behaviorproof/config.json to read them',
    ],
  );
});

test("a second setup run with a Cucumber suite changes nothing", () => {
  const repo = repository();
  commitFeature(repo);
  assert.equal(setup(repo).status, 0);

  const files = git(repo, "ls-files", "--others", "--exclude-standard")
    .trim()
    .split("\n");

  const before = files.map((file) =>
    readFileSync(path.join(repo, file), "utf8"),
  );

  const status = git(repo, "status", "--porcelain");
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(repo, "status", "--porcelain"), status);
  assert.deepEqual(
    files.map((file) => readFileSync(path.join(repo, file), "utf8")),
    before,
  );
  assert.ok(
    result.stdout
      .trim()
      .split("\n")
      .slice(1)
      .every((line) => /^[+=~] /.test(line)),
  );
  assert.match(
    result.stdout,
    /^= found Cucumber scenarios in 1 feature file$/m,
  );
});

test("an unreadable feature file is still found and named", () => {
  const repo = repository();
  commitFeature(repo, "Scenario: Pay\n    Then payment succeeds\n");
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    JSON.parse(
      readFileSync(path.join(repo, ".behaviorproof/config.json"), "utf8"),
    ).cucumber,
    true,
  );
  assert.match(result.stdout, /~ No tests read: features\/payment.feature/);
});

test("setup leaves a scenario without results out of the first catalogue", () => {
  const repo = repository();
  commitFeature(repo);
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    JSON.parse(
      readFileSync(path.join(repo, ".behaviorproof/catalogue.json"), "utf8"),
    ),
    [],
  );
});

test("setup writes a config that lists every Playwright library the suite imports", () => {
  const repo = repository();
  commitSuite(repo);
  const result = setup(repo);
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout, /Cucumber/);
  assert.deepEqual(
    JSON.parse(
      readFileSync(path.join(repo, ".behaviorproof/config.json"), "utf8"),
    ),
    {
      playwrightImports: [
        "@playwright/test",
        "@playwright/experimental-ct-react",
      ],
    },
  );
});

test("setup leaves an existing config byte for byte as it was", () => {
  const repo = repository();
  mkdirSync(path.join(repo, ".behaviorproof"));
  const file = path.join(repo, ".behaviorproof/config.json");
  writeFileSync(file, "{  }\n");
  assert.equal(setup(repo).status, 0);
  assert.equal(readFileSync(file, "utf8"), "{  }\n");
});

test("a suite whose files read no tests is named in setup's summary", () => {
  const repo = repository();
  commitSuite(repo);
  const result = setup(repo);
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stdout, /No tests read: b.spec.ts/);
  writeFileSync(
    path.join(repo, "broken.spec.ts"),
    'import { test } from "@playwright/test"; test(',
  );
  git(repo, "add", "broken.spec.ts");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "broken spec",
  );
  const rerun = setup(repo);
  assert.equal(rerun.status, 0);
  assert.match(rerun.stdout, /~ No tests read: broken.spec.ts/);
  assert.doesNotMatch(rerun.stdout, /No tests read: b.spec.ts/);
  assert.match(rerun.stdout, /^Repository:/);
  assert.ok(
    rerun.stdout
      .trim()
      .split("\n")
      .slice(1)
      .every((line) => /^[+=~] /.test(line)),
  );
});

test("with setup's config committed, inventory reads every test", () => {
  const repo = repository();
  commitSuite(repo);
  assert.equal(setup(repo).status, 0);
  git(repo, "add", ".behaviorproof/config.json");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "config",
  );

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "inventory",
      "--cwd",
      repo,
      "--ref",
      "HEAD",
      "--out",
      path.join(repo, "inventory.md"),
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /2 E2E tests/);
});

test("setup installs workflows when committed config JSON is invalid", () => {
  const repo = repository();
  mkdirSync(path.join(repo, ".behaviorproof"));
  writeFileSync(path.join(repo, ".behaviorproof/config.json"), "invalid");
  git(repo, "add", ".behaviorproof/config.json");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "invalid config",
  );
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);

  for (const name of names)
    assert.equal(workflow(repo, name), readFileSync(`example/${name}`, "utf8"));
  assert.match(
    result.stdout,
    /~ kept .behaviorproof\/config.json \(capture could not read the suite:/,
  );
  assert.equal(
    readFileSync(path.join(repo, ".behaviorproof/config.json"), "utf8"),
    "invalid",
  );
});

test("setup writes a first catalogue and keeps edited wording on a rerun", () => {
  const repo = repository();
  commitSuite(repo);
  assert.equal(setup(repo).status, 0);
  const file = path.join(repo, ".behaviorproof/catalogue.json");
  const entries = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(entries.length, 2);
  const parsed = readCatalogue(readFileSync(file, "utf8"));
  assert.ok("entries" in parsed);

  const suite = captureSuite({
    cwd: repo,
    ref: "HEAD",
    config: parseConfig({
      playwrightImports: [
        "@playwright/test",
        "@playwright/experimental-ct-react",
      ],
    }),
  });

  assert.deepEqual(
    entries.flatMap((entry: { testIds: string[] }) => entry.testIds).sort(),
    suite.tests.map((test) => test.id).sort(),
  );

  const capture = parseCaptureArtifact({
    schemaVersion: 1,
    base: { ref: "(none)", tests: [] },
    head: { ref: suite.ref, tests: suite.tests },
    testChanges: suite.tests.map((test) => ({
      path: test.path,
      status: "added",
      testId: test.id,
      title: test.title,
    })),
    prBody: "",
    diffs: [],
  });

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.deepEqual(
    parsed.entries.map((entry) => entry.key).sort(),
    proposedCatalogue(report, capture)
      .map((entry) => entry.key)
      .sort(),
  );
  entries[0].given = "a person reads the page";
  const edited = JSON.stringify(entries);
  writeFileSync(file, edited);
  assert.equal(setup(repo).status, 0);
  assert.equal(readFileSync(file, "utf8"), edited);
});

test("committing setup accepts the catalogue for a docs-only pull request", () => {
  const repo = repository();
  commitSuite(repo);
  assert.equal(setup(repo).status, 0);
  git(repo, "add", ".");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "accept catalogue",
  );
  writeFileSync(path.join(repo, "README.md"), "Docs only\n");
  git(repo, "add", "README.md");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "docs",
  );

  const capture = captureRepository({
    cwd: repo,
    baseRef: "HEAD~1",
    headRef: "HEAD",
    prBody: "## Behaviour changes\n\nNone",
  });

  const report = createBehaviourReport(
    capture,
    reviewDeterministically(capture),
  );

  assert.equal(
    renderReport(report).trim(),
    [
      "<!-- behaviorproof-report -->",
      'No production code or E2E changes. This matches the PR\'s "Behaviour change: none".',
      "",
      "Changed: docs, 1 file (`README.md`).",
    ].join("\n"),
  );
  assert.doesNotMatch(
    renderReport(report),
    /catalogue is missing or empty|has no entry/,
  );
  assert.equal(capture.head.catalogue?.length, 2);
});

test("a skipped test gets no first catalogue entry", () => {
  const repo = repository();
  writeFileSync(
    path.join(repo, "skip.spec.ts"),
    'import { test, expect } from "@playwright/test"; test.skip("opens", async ({ page }) => { await page.goto("/"); await page.getByRole("button").click(); await expect(page.getByText("Hello")).toBeVisible(); });',
  );
  git(repo, "add", ".");
  git(
    repo,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-m",
    "skipped suite",
  );
  assert.equal(setup(repo).status, 0);
  assert.deepEqual(
    JSON.parse(
      readFileSync(path.join(repo, ".behaviorproof/catalogue.json"), "utf8"),
    ),
    [],
  );
});

test("setup names a catalogue write failure without blaming the config", () => {
  const repo = repository();
  mkdirSync(path.join(repo, ".behaviorproof"));
  symlinkSync(
    "missing/catalogue.json",
    path.join(repo, ".behaviorproof/catalogue.json"),
  );
  const result = setup(repo);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /~ no catalogue written /);
  assert.doesNotMatch(result.stdout, /kept .behaviorproof\/config.json/);
});

test("setup adds one pointer to AGENTS.md and leaves CLAUDE.md alone on reruns", () => {
  const repo = repository();
  writeFileSync(path.join(repo, "AGENTS.md"), "# Local rules\n");
  writeFileSync(path.join(repo, "CLAUDE.md"), "# Claude rules\n");
  assert.equal(setup(repo).status, 0);

  const first = readFileSync(path.join(repo, "AGENTS.md"), "utf8");
  assert.ok(first.startsWith("# Local rules\n"));
  assert.match(first, /<!-- behaviorproof:start -->/);
  assert.match(first, /Given\/When\/Then/);
  assert.ok(first.includes("Skills: `.agents/skills/`"));
  assert.equal(
    readFileSync(path.join(repo, "CLAUDE.md"), "utf8"),
    "# Claude rules\n",
  );
  assert.equal(setup(repo).status, 0);
  assert.equal(readFileSync(path.join(repo, "AGENTS.md"), "utf8"), first);
});

test("the consumer's agents:check passes after setup", () => {
  const repo = repository();
  assert.equal(setup(repo).status, 0);

  const result = spawnSync(process.execPath, ["scripts/check-agents.mjs"], {
    cwd: repo,
    encoding: "utf8",
  });

  assert.equal(result.status, 0, result.stderr);
  const first = readFileSync(path.join(repo, "AGENTS.md"), "utf8");
  assert.equal(setup(repo).status, 0);
  assert.equal(readFileSync(path.join(repo, "AGENTS.md"), "utf8"), first);
  assert.ok(
    readFileSync(path.join(repo, "AGENTS.md"), "utf8").split("\n").length < 60,
  );
});

test("setup writes the same kit as init --agents apart from the entry pointer", () => {
  const repo = repository();
  const alias = repository();

  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli.ts", "init", "--agents", "--cwd", alias],
    { encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(setup(repo).status, 0);

  for (const file of git(alias, "ls-files", "--others", "--exclude-standard")
    .trim()
    .split("\n")) {
    const expected = readFileSync(path.join(alias, file), "utf8");
    const actual = readFileSync(path.join(repo, file), "utf8");

    assert.equal(
      file === "AGENTS.md"
        ? actual.split("<!-- behaviorproof:start -->")[0]
        : actual,
      expected,
      file,
    );
  }
});

test("setup adds the pointer to CLAUDE.md when it is the only entry", () => {
  const repo = repository();
  writeFileSync(path.join(repo, "CLAUDE.md"), "# Local\n");
  assert.equal(setup(repo).status, 0);
  assert.match(
    readFileSync(path.join(repo, "CLAUDE.md"), "utf8"),
    /^# Local\n<!-- behaviorproof:start -->/,
  );
});

for (const entry of ["AGENTS.md", "CLAUDE.md"]) {
  test(`setup skips a linked ${entry} without changing its outside target`, () => {
    const repo = repository();
    const outside = path.join(folder(), "rules.md");
    writeFileSync(outside, "# Outside rules\n");
    symlinkSync(outside, path.join(repo, entry));
    const result = setup(repo);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(outside, "utf8"), "# Outside rules\n");
    assert.match(
      result.stdout,
      new RegExp(`~ no pointer added to ${entry}.*link`),
    );
  });
}

test("setup names entry and package edits and keeps tab indentation", () => {
  const repo = repository();
  writeFileSync(path.join(repo, "AGENTS.md"), "# Rules\n");
  writeFileSync(path.join(repo, "package.json"), '{\n\t"name": "app"\n}\n');
  const result = setup(repo);

  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /\+ added the BehaviorProof pointer to AGENTS.md/,
  );
  assert.match(result.stdout, /package.json/);
  const manifest = readFileSync(path.join(repo, "package.json"), "utf8");

  assert.match(manifest, /\n\t"scripts":/);
  assert.match(
    manifest,
    /\n\t\t"agents:check": "node scripts\/check-agents.mjs"/,
  );
});

for (const entry of ["AGENTS.md", "CLAUDE.md"]) {
  test(`setup preserves every byte after an unfinished marker in ${entry}`, () => {
    const repo = repository();

    const original =
      "# Rules\n<!-- behaviorproof:start -->\n## My instructions\nKeep every byte.\n";

    writeFileSync(path.join(repo, entry), original);
    const result = setup(repo);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(path.join(repo, entry), "utf8"), original);
    assert.match(
      result.stdout,
      new RegExp(`~ no pointer added to ${entry}.*unfinished`),
    );
  });
}

test("setup skips the kit when a kit path is a link", () => {
  const repo = repository();
  const outside = folder();
  symlinkSync(outside, path.join(repo, ".agents"));
  const result = setup(repo);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /~ no agent kit written.*link/);
  assert.deepEqual(readdirSync(outside), []);
});

for (const layout of ["fresh", "claude", "both"]) {
  test(`setup installs each skill once with the ${layout} skills layout`, () => {
    const repo = repository();

    if (layout !== "fresh") {
      mkdirSync(path.join(repo, ".claude/skills/other"), { recursive: true });
      writeFileSync(
        path.join(repo, ".claude/skills/other/SKILL.md"),
        "host skill",
      );
    }

    if (layout === "both")
      mkdirSync(path.join(repo, ".agents/skills"), { recursive: true });
    assert.equal(setup(repo).status, 0);
    const chosen = layout === "claude" ? ".claude/skills" : ".agents/skills";
    const other = layout === "claude" ? ".agents/skills" : ".claude/skills";

    for (const name of skillNames) {
      const text = readFileSync(
        path.join(repo, chosen, name, "SKILL.md"),
        "utf8",
      );

      assert.ok(text.startsWith(`---\nname: ${name}\n`));
      assert.match(text, /\ndescription: [^\n]+\n---\n/);
      assert.ok(text.includes("<!-- behaviorproof-kit -->"));
      assert.equal(existsSync(path.join(repo, other, name)), false);
    }

    assert.ok(
      readFileSync(path.join(repo, "AGENTS.md"), "utf8").includes(
        `Skills: \`${chosen}/\``,
      ),
    );

    if (layout !== "fresh")
      assert.equal(
        readFileSync(path.join(repo, ".claude/skills/other/SKILL.md"), "utf8"),
        "host skill",
      );

    if (layout === "claude")
      assert.equal(existsSync(path.join(repo, ".agents/skills")), false);
  });
}

test("a rerun keeps the skills where they are and preserves edits", () => {
  const repo = repository();
  mkdirSync(path.join(repo, ".claude/skills"), { recursive: true });
  assert.equal(setup(repo).status, 0);
  const files = skillNames.map((name) => `.claude/skills/${name}/SKILL.md`);
  writeFileSync(path.join(repo, files[0]!), "edited skill\n");

  const before = files.map((file) =>
    readFileSync(path.join(repo, file), "utf8"),
  );

  mkdirSync(path.join(repo, ".agents/skills"), { recursive: true });
  const status = git(repo, "status", "--porcelain");
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(repo, "status", "--porcelain"), status);
  assert.deepEqual(
    files.map((file) => readFileSync(path.join(repo, file), "utf8")),
    before,
  );
  assert.deepEqual(readdirSync(path.join(repo, ".agents/skills")), []);
  assert.ok(result.stdout.includes(`= kept ${files[0]} (already present)`));
});

test("setup skips the kit when the skills folder is a link", () => {
  const repo = repository();
  const outside = folder();
  mkdirSync(path.join(repo, ".agents"));
  symlinkSync(outside, path.join(repo, ".agents/skills"));
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /~ no agent kit written \(.*skills.* is a link\)/,
  );
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(existsSync(path.join(repo, "AGENTS.md")), false);
});

for (const command of [setup, init]) {
  for (const parent of [".agents", ".claude"]) {
    test(`${command.name} refuses a file at ${parent}`, () => {
      const repo = repository();
      const other = parent === ".agents" ? ".claude" : ".agents";
      mkdirSync(path.join(repo, other));
      writeFileSync(path.join(repo, parent), "keep me");
      const result = command(repo);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(
        result.stdout.includes(`~ no agent kit written (${parent} is a file)`),
      );
      assert.equal(result.stderr, "");
      assert.equal(readFileSync(path.join(repo, parent), "utf8"), "keep me");
      assert.deepEqual(readdirSync(path.join(repo, other)), []);
      assert.equal(existsSync(path.join(repo, "AGENTS.md")), false);
    });
  }

  for (const skills of [".agents/skills", ".claude/skills"]) {
    test(`${command.name} refuses a file at ${skills}`, () => {
      const repo = repository();
      mkdirSync(path.dirname(path.join(repo, skills)), { recursive: true });
      writeFileSync(path.join(repo, skills), "keep me");
      const result = command(repo);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(
        result.stdout.includes(`~ no agent kit written (${skills} is a file)`),
      );
      assert.equal(result.stderr, "");
      assert.equal(readFileSync(path.join(repo, skills), "utf8"), "keep me");
      assert.equal(existsSync(path.join(repo, "AGENTS.md")), false);
    });
  }
}

for (const target of [".agents/skills", ".claude/skills", ".agents"]) {
  test(`init refuses a link at ${target}`, () => {
    const repo = repository();
    const outside = folder();
    mkdirSync(path.dirname(path.join(repo, target)), { recursive: true });
    symlinkSync(outside, path.join(repo, target));
    const result = init(repo);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /~ no agent kit written .* is a link/);
    assert.equal(result.stderr, "");
    assert.deepEqual(readdirSync(outside), []);
    assert.equal(existsSync(path.join(repo, "AGENTS.md")), false);
  });
}

for (const answer of [undefined, "", "\n", "no\n", "anthropic\n", "openai\n"]) {
  test(`setup assessment choice ${JSON.stringify(answer)} is safe and repeatable`, () => {
    const repo = repository();
    const result = setup(repo, folder(), answer);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^= .*assessment.*No.*OpenAI.*Anthropic/m);
    const file = path.join(repo, ".behaviorproof/config.json");
    const before = readFileSync(file, "utf8");
    const provider = answer?.trim();
    const on = provider === "openai" || provider === "anthropic";
    assert.deepEqual(
      JSON.parse(before).assessment,
      on ? { enabled: true, provider } : undefined,
    );

    if (on) {
      assert.match(
        result.stdout,
        provider === "anthropic"
          ? /Anthropic.*claude-opus-5-5.*PR description.*diff/
          : /OpenAI.*gpt-5.4.*PR description.*diff/,
      );
    } else {
      assert.match(result.stdout, /^= .*assessment is off/m);
      assert.match(
        result.stdout,
        /^= .*assessment.enabled.*assessment.provider.*\.behaviorproof\/config.json.*repository secret.*gitignored.*\.behaviorproof\/local.json.*PR description.*diff.*provider/m,
      );
    }

    const files = git(repo, "ls-files", "--others", "--exclude-standard")
      .trim()
      .split("\n");

    const contents = files.map((name) =>
      readFileSync(path.join(repo, name), "utf8"),
    );

    for (const output of [result.stdout, result.stderr, ...contents])
      for (const key of ["test-key-xyz", "anthropic-test-key-xyz"])
        assert.equal(output.includes(key), false);

    const rerun = setup(repo, folder(), answer);
    assert.equal(rerun.status, 0, rerun.stderr);
    assert.equal(readFileSync(file, "utf8"), before);
    assert.deepEqual(
      files.map((name) => readFileSync(path.join(repo, name), "utf8")),
      contents,
    );
    assert.deepEqual(
      rerun.stdout.split("\n").filter((line) => line.includes("assessment")),
      result.stdout.split("\n").filter((line) => line.includes("assessment")),
    );
  });
}

test("setup changes only assessment fields when a provider is explicitly chosen", () => {
  const repo = repository();
  mkdirSync(path.join(repo, ".behaviorproof"));
  const file = path.join(repo, ".behaviorproof/config.json");
  const original = '{ "cucumber": true, "assessment": { "enabled": false } }\n';
  writeFileSync(file, original);
  assert.equal(setup(repo).status, 0);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(setup(repo, folder(), "Anthropic\n").status, 0);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    cucumber: true,
    assessment: { enabled: true, provider: "anthropic" },
  });
  const result = setup(repo);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /Anthropic.*claude-opus-5-5.*PR description.*diff/,
  );
});

test("setup installs a guide with the current record headings", () => {
  const repo = repository();
  assert.equal(setup(repo).status, 0);

  const guide = readFileSync(
    path.join(repo, ".agents/skills/behaviorproof-read-record/SKILL.md"),
    "utf8",
  );

  assert.match(guide, /New behaviours proven by E2E/);
  assert.match(guide, /Test helpers changed/);
  assert.match(
    guide,
    /🔁 instead when the description was read and every entry under it is declared and its own test proves the change\./,
  );
});
