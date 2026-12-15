import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

// The public repository's two workflows. test/public-tree.test.ts checks
// every exported workflow for the runner and the repository condition; this
// file pins what each one runs.
const ci = readFileSync(".github/workflows/public-ci.yml", "utf8");
const release = readFileSync(".github/workflows/public-release.yml", "utf8");

const withoutComments = (yaml: string) => yaml.replace(/^\s*#.*\n/gm, "");

// One job's lines, from its key to the next job.
function job(yaml: string, name: string): string {
  const body = withoutComments(yaml)
    .split(/^jobs:\n/m)[1]
    ?.split(new RegExp(`^ {2}${name}:\\n`, "m"))[1]
    ?.split(/^ {2}\S/m)[0];

  assert.ok(body, `job ${name}`);

  return body;
}

function triggers(yaml: string): string | undefined {
  return withoutComments(yaml)
    .split(/^on:\n/m)[1]
    ?.split(/^\S/m)[0]
    ?.trimEnd();
}

// Each one-line `run:` step, whether or not the step has a name.
const runs = (body: string) =>
  [...body.matchAll(/^ {6}(?:- | {2})run: ([^|\s].*)$/gm)].map(
    ([, run]) => run!,
  );

// SAFETY: the committed package manifest defines scripts as command strings.
const { scripts } = JSON.parse(readFileSync("package.json", "utf8")) as {
  scripts: Record<string, string>;
};

test("the public check runs on pull requests and pushes to main, and when the release calls it", () => {
  assert.equal(
    triggers(ci),
    "  pull_request:\n  push:\n    branches: [main]\n  workflow_call:",
  );
  assert.doesNotMatch(ci, /pull_request_target|paths(?:-ignore)?:/);
});

test("the public check has a read-only token and no secrets", () => {
  const config = withoutComments(ci);

  assert.match(config, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal([...config.matchAll(/permissions:/g)].length, 1);
  assert.doesNotMatch(config, /\bsecrets\b|: write\b|id-token/);
});

test("every public check job installs with the lockfile and builds before it checks", () => {
  for (const name of ["verify", "test", "fixture"]) {
    const steps = runs(job(ci, name));

    assert.deepEqual(
      steps.slice(0, 2),
      ["pnpm install --frozen-lockfile --ignore-scripts", "pnpm run build"],
      name,
    );
    assert.match(
      job(ci, name),
      /npm install --prefix "\$RUNNER_TEMP\/pnpm" pnpm@11\.3\.0 --ignore-scripts/,
      name,
    );
    assert.match(job(ci, name), / {4}timeout-minutes: \d+\n/, name);
  }
});

// A contributor runs `pnpm run check` and the other checks in the Definition
// of Done; .husky/pre-push runs them in this order. The public check runs the
// same scripts, with check's test step moved to the test job.
test("verify runs pnpm run check without its tests, then every pre-push check, in order, then actionlint", () => {
  const checkParts = scripts.check!.split(" && ").map((part) => part.trim());
  assert.equal(checkParts.at(-1), "pnpm test");

  const prePush = [
    ...readFileSync(".husky/pre-push", "utf8").matchAll(/^pnpm run (\S+)$/gm),
  ].map(([, script]) => `pnpm run ${script}`);

  assert.equal(prePush[0], "pnpm run check");

  const steps = runs(job(ci, "verify"));

  assert.deepEqual(steps.slice(1, -1), [
    ...checkParts.slice(0, -1),
    ...prePush.slice(1),
  ]);
  assert.match(
    steps.at(-1)!,
    /^docker run --rm -v "\$PWD:\/repo" -w \/repo rhysd\/actionlint@sha256:[0-9a-f]{64} -shellcheck= -pyflakes=$/,
  );
  // The same image the docs tell a contributor to run.
  const image = steps.at(-1)!.match(/rhysd\/actionlint@sha256:[0-9a-f]{64}/);
  assert.ok(readFileSync("docs/quality-gates.md", "utf8").includes(image![0]));
});

// The same scan the private repository's verify job runs, from the same image.
// It needs no secret, no licence key and no third-party action.
test("verify scans the checked-out tree with gitleaks, from an image pinned by digest, before it installs anything", () => {
  const body = job(ci, "verify");

  const scan = body
    .split("      - name: gitleaks\n        run: |\n")[1]
    ?.split("\n")[0]
    ?.trim();

  assert.equal(
    scan?.replace(/@sha256:[0-9a-f]{64}/, "@sha256:<digest>"),
    'docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:<digest> dir /repo --config /repo/.gitleaks.toml --redact --no-banner --exit-code 1',
  );
  assert.ok(body.indexOf("name: gitleaks") > body.indexOf("actions/checkout@"));
  assert.ok(
    body.indexOf("name: gitleaks") < body.indexOf("name: Install pnpm"),
  );
});

test("every check the Definition of Done names runs in the public check", () => {
  const named = [
    ...readFileSync(".agents/DEFINITION_OF_DONE.md", "utf8").matchAll(
      /`pnpm run ([\w:-]+)`/g,
    ),
  ].map(([, script]) => script!);

  assert.ok(named.includes("check"));
  const all = ["verify", "fixture"].flatMap((name) => runs(job(ci, name)));

  for (const script of named.filter((name) => name !== "check"))
    assert.ok(all.includes(`pnpm run ${script}`), script);
});

test("the test job runs every Vitest project, one job each, and drops none", () => {
  const config = readFileSync("vitest.config.ts", "utf8");

  const projects = [
    ...[...config.matchAll(/^ {10}name: "([\w-]+)",$/gm)].map(([, n]) => n!),
    ...[...config.matchAll(/^ {6}shard\("([\w-]+)"\),$/gm)].map(
      ([, n]) => `github-e2e-${n}`,
    ),
  ];

  assert.ok(projects.includes("unit"));
  assert.equal(projects.length, 5);

  const body = job(ci, "test");

  const matrix = [
    ...(body.split("project:\n")[1]?.matchAll(/^ {10}- ([\w-]+)$/gm) ?? []),
  ].map(([, project]) => project!);

  assert.deepEqual(matrix, projects);
  assert.match(body, /fail-fast: false/);
  assert.match(body, /VITEST_PROJECT: \$\{\{ matrix\.project \}\}/);
  assert.equal(
    runs(body).at(-1),
    'pnpm exec vitest run --project "$VITEST_PROJECT"',
  );
});

test("the fixture job runs the Playwright suite, the recording run and its check, then the React sample", () => {
  assert.deepEqual(runs(job(ci, "fixture")).slice(2), [
    "pnpm exec playwright install --with-deps chromium",
    "pnpm exec playwright test",
    "pnpm run fixture:coverage",
    "pnpm run fixture:coverage:check",
    "pnpm run sample:e2e",
  ]);
});

test("the release runs only on a pushed vX.Y.Z tag", () => {
  assert.equal(triggers(release), '  push:\n    tags: ["v*.*.*"]');
  assert.match(
    release,
    /^concurrency:\n {2}group: public-release\n {2}cancel-in-progress: false$/m,
  );
});

test("the release refuses a tag that is not the package.json version before anything else", () => {
  const tag = job(release, "tag");

  assert.match(tag, /TAG: \$\{\{ github\.ref_name \}\}/);
  assert.equal(runs(tag).at(-1), 'node scripts/check-release-tag.ts "$TAG"');
  assert.match(job(release, "checks"), /needs: \[tag\]/);
  assert.match(job(release, "publish"), /needs: \[tag, checks\]/);
});

test("the release runs the public check on the tagged commit before it publishes", () => {
  assert.match(
    job(release, "checks"),
    /^ {4}uses: \.\/\.github\/workflows\/public-ci\.yml$/m,
  );
  assert.doesNotMatch(job(release, "checks"), /secrets/);
});

test("only the publish job can get an identity token, and the workflow uses no environment", () => {
  const config = withoutComments(release);

  assert.match(config, /^permissions:\n {2}contents: read\n\n/m);
  assert.equal([...config.matchAll(/id-token: write/g)].length, 1);
  assert.match(
    job(release, "publish"),
    /^ {4}permissions:\n {6}contents: read\n {6}id-token: write\n/m,
  );
  assert.doesNotMatch(config, /environment:/);
});

test("the release publishes with provenance through trusted publishing, with NPM_TOKEN only as a fallback", () => {
  const publish = job(release, "publish");

  assert.match(publish, /registry-url: "https:\/\/registry\.npmjs\.org"/);
  // Trusted publishing needs npm 11.5.1 or later.
  const npm = publish.match(/npm install -g npm@(\d+)\.(\d+)\.(\d+) /);
  assert.ok(npm, "installs a pinned npm");
  const [major, minor, patch] = npm.slice(1).map(Number);
  assert.ok(
    major! > 11 ||
      (major === 11 && (minor! > 5 || (minor === 5 && patch! >= 1))),
    npm[0],
  );

  const step = publish.split("      - name: Publish to npm\n")[1];
  assert.ok(step);
  assert.match(step, /NODE_AUTH_TOKEN: \$\{\{ secrets\.NPM_TOKEN \}\}/);
  assert.match(step, /npm publish --provenance --access public\n/);
  assert.doesNotMatch(step, /--ignore-scripts|--dry-run/);
  assert.equal([...release.matchAll(/secrets\./g)].length, 1);
  assert.equal([...publish.matchAll(/npm publish/g)].length, 1);
});
