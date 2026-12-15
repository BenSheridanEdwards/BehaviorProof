// A changed React line names the test that ran it, and a changed line no test runs is named too.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const repository = fileURLToPath(new URL("..", import.meta.url));

const cli =
  process.env.BEHAVIORPROOF_TEST_CLI ??
  path.join(repository, "bin/behaviorproof.mjs");

// Git hooks export repository overrides that would redirect a fixture's Git commands.
const gitEnvironment = { ...process.env };

for (const name of execFileSync("git", ["rev-parse", "--local-env-vars"], {
  encoding: "utf8",
}).split(/\s+/)) {
  delete gitEnvironment[name];
}

// CI names this repository's head commit; the sample repository has its own.
delete gitEnvironment.BEHAVIORPROOF_HEAD_SHA;

const root = realpathSync(
  mkdtempSync(path.join(tmpdir(), "behaviorproof-linked-record-")),
);

const cwd = path.join(root, "shop");

function git(...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    env: gitEnvironment,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function commit(message: string) {
  git("add", ".");
  git("commit", "-qm", message);

  return git("rev-parse", "HEAD");
}

// The public CLI throws here when it exits with an error.
function behaviorproof(...args: string[]) {
  return execFileSync(process.execPath, [cli, ...args], {
    cwd,
    env: gitEnvironment,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// The sample installs what a user installs. Its packages come from this
// repository's node_modules, and behaviorproof is this checkout.
function install() {
  const modules = path.join(cwd, "node_modules");
  mkdirSync(path.join(modules, "@playwright"), { recursive: true });
  mkdirSync(path.join(modules, "@vitejs"), { recursive: true });

  for (const name of [
    "react",
    "react-dom",
    "vite",
    "@vitejs/plugin-react",
    "@playwright/test",
  ])
    symlinkSync(
      realpathSync(path.join(repository, "node_modules", name)),
      path.join(modules, name),
    );
  symlinkSync(repository, path.join(modules, "behaviorproof"));
}

const listening = z.object({ port: z.number() });

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
      .once("error", reject)
      .listen(0, () => {
        const { port } = listening.parse(server.address());
        server.close(() => resolve(port));
      });
  });
}

// Run the sample's Playwright tests in Chromium, recorded as a user records
// them: against Vite's dev server, or a production build that vite preview
// serves.
async function runTests(server: "dev" | "preview", files: string[]) {
  const run = spawnSync(
    process.execPath,
    [path.join(cwd, "node_modules/@playwright/test/cli.js"), "test", ...files],
    {
      cwd,
      env: {
        ...gitEnvironment,
        SAMPLE_PORT: String(await freePort()),
        SAMPLE_SERVER: server,
        // The web server's own output, for the diagnosis below.
        DEBUG: "pw:webserver",
      },
      encoding: "utf8",
    },
  );

  assert.equal(run.status, 0, `${run.stdout}\n${run.stderr}`);
  lastRun = `${run.stdout}\n${run.stderr}`;
}

let lastRun = "";

// Why a recording is incomplete: each omission with its first example, and
// the end of the test run's output. Shown only when an assertion fails.
function diagnosis(name: string) {
  const file = path.join(root, `${name}-evidence.json`);
  const summary = behaviorproof("coverage", "--out", file);

  const evidence: { omitted: unknown[] } = JSON.parse(
    readFileSync(file, "utf8"),
  );

  return `${summary}${JSON.stringify(evidence.omitted, null, 2)}\n${clientDifference()}\n${lastRun.slice(-4000)}`;
}

// The lines of the served Vite client that differ from the installed one,
// so a failed proof shows what the dev server changed.
function clientDifference() {
  const folder = path.join(cwd, "test-results/behaviorproof-coverage");

  const dumps = readdirSync(folder).map((name) =>
    readFileSync(path.join(folder, name), "utf8"),
  );

  const served = dumps
    .flatMap((text) => {
      const dump: { browser?: { url: string; text: string }[] } =
        JSON.parse(text);

      return dump.browser ?? [];
    })
    .find((script) => script.url.endsWith("/@vite/client"));

  if (!served) return "No /@vite/client script was recorded.";

  const installed = readFileSync(
    path.join(cwd, "node_modules/vite/dist/client/client.mjs"),
    "utf8",
  ).split("\n");

  const lines = served.text.split("\n");

  return lines
    .map((line, index) => ({ line, index }))
    .filter(({ line, index }) => line !== installed[index])
    .slice(0, 40)
    .map(
      ({ line, index }) =>
        `${index + 1}: served ${JSON.stringify(line.slice(0, 200))} installed ${JSON.stringify((installed[index] ?? "").slice(0, 200))}`,
    )
    .join("\n");
}

function captureId(base: string, head: string) {
  const file = path.join(root, "first-capture.json");
  behaviorproof("capture", "--base", base, "--head", head, "--out", file);

  const artifact: { head: { tests: { id: string; path: string }[] } } =
    JSON.parse(readFileSync(file, "utf8"));

  return artifact.head.tests.find(
    (test) => test.path === "e2e/checkout.spec.ts",
  )!.id;
}

function acceptedShop() {
  cpSync(path.join(repository, "sample/react-checkout"), cwd, {
    recursive: true,
  });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Product test");
  git("config", "user.email", "product-test@example.invalid");
  git("add", "--", ".", ":!e2e");
  git("commit", "-qm", "checkout app");
  const app = git("rev-parse", "HEAD");
  const tested = commit("checkout tests");
  mkdirSync(path.join(cwd, ".behaviorproof"));
  writeFileSync(
    path.join(cwd, ".behaviorproof/catalogue.json"),
    JSON.stringify([
      {
        key: "guest-payment",
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays",
        then: ["the payment is confirmed"],
        testIds: [captureId(app, tested)],
      },
    ]),
  );

  return commit("accept the payment wording");
}

// One pull request from base: a branch that edits component lines.
function change(base: string, branch: string, edits: [string, string][]) {
  git("switch", "-q", "-c", branch, base);
  const component = path.join(cwd, "src/Checkout.tsx");
  const before = readFileSync(component, "utf8");

  writeFileSync(
    component,
    edits.reduce((text, [from, to]) => text.replace(from, to), before),
  );

  return {
    head: commit(branch),
    lines: edits.map(
      ([from]) =>
        before.split("\n").findIndex((text) => text.includes(from)) + 1,
    ),
  };
}

// The record a person reads after the run, from the local recording.
function readRecord(base: string, head: string, name: string) {
  const body = path.join(root, "body.md");
  writeFileSync(body, "## Behaviour changes\n\n- Behaviour change: None.\n");
  const capture = path.join(root, `${name}-capture.json`);
  behaviorproof(
    "capture",
    "--base",
    base,
    "--head",
    head,
    "--pr-body-file",
    body,
    "--out",
    capture,
  );
  const out = path.join(root, name);
  behaviorproof(
    "report",
    "--capture",
    capture,
    "--agent",
    "none",
    "--coverage",
    "test-results/behaviorproof-coverage",
    "--out",
    out,
  );

  return readFileSync(path.join(out, "report.md"), "utf8");
}

try {
  const base = acceptedShop();
  install();

  // Vite's dev server, as the README sets it up. One pull request changes
  // the heading, which the payment test runs, and the gift-wrap note, which
  // no test runs. Vite's own modules and the React preamble are proved to
  // be the tools', so the recording is complete and the record says both.
  const both = change(base, "heading-and-note", [
    ["<h1>Checkout</h1>", "<h1>Pay for your order</h1>"],
    ['setNote("Gift wrapped");', 'setNote("Gift wrapped with a card");'],
  ]);

  const [heading, note] = both.lines;

  await runTests("dev", ["e2e/checkout.spec.ts"]);
  const record = readRecord(base, both.head, "complete");
  const why = `${record}\n${diagnosis("complete")}`;

  assert.match(
    record,
    new RegExp(
      `^- \\*\\*Given\\*\\* the guest is at checkout, \\*\\*when\\*\\* the guest pays, \\*\\*then\\*\\* the payment is confirmed\\.\\n {2}1 test runs the lines you changed: \`src/Checkout\\.tsx:${heading}\`$`,
      "m",
    ),
    why,
  );
  assert.ok(
    record.includes(
      `- No test runs these changed lines: \`src/Checkout.tsx:${note}\``,
    ),
    why,
  );
  assert.match(record, /The recording is complete\./, why);
  assert.doesNotMatch(
    record,
    /can't yet link app code|can't tell which other behaviours/,
    why,
  );
  assert.match(
    record,
    /Coverage is advisory and from a local recording, not a CI run\. Running a line is not checking it\./,
  );

  // The gift-wrap test opens its own browser context and runs the note in a
  // page the recorder does not record, so the record never says no test
  // runs it.
  await runTests("dev", []);
  const ownContext = readRecord(base, both.head, "own-context");

  assert.doesNotMatch(
    ownContext,
    /No test runs these changed lines/,
    ownContext,
  );
  assert.match(
    ownContext,
    /The recording is incomplete, so no line is called unrun or run only in setup\./,
    ownContext,
  );
  process.stdout.write(
    `Linked code record proof passed for fixture ${base}..${both.head}\n`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
