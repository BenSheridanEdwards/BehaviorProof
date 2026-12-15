// An added E2E test shows as a new behaviour in given, when and then words, with its file and title.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const cli =
  process.env.BEHAVIORPROOF_TEST_CLI ??
  fileURLToPath(new URL("../bin/behaviorproof.mjs", import.meta.url));

// Git hooks export repository overrides that would redirect a fixture's Git commands.
const gitEnvironment = { ...process.env };

for (const name of execFileSync("git", ["rev-parse", "--local-env-vars"], {
  encoding: "utf8",
}).split(/\s+/)) {
  delete gitEnvironment[name];
}

const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-new-record-"));
const cwd = path.join(root, "shop");

const payment = `import {test,expect} from '@playwright/test';
test('a guest pays by card and sees the payment confirmed', async ({page}) => {
  await page.goto('/checkout');
  await page.getByRole('button',{name:'Pay'}).click();
  await expect(page.getByText('Payment complete')).toBeVisible();
});
`;

function git(...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    env: gitEnvironment,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function put(file: string, text: string) {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  writeFileSync(path.join(cwd, file), text);
}

function commit(message: string) {
  git("add", ".");
  git("commit", "-qm", message);

  return git("rev-parse", "HEAD");
}

// The public CLI throws here when it exits with an error.
function behaviorproof(...args: string[]) {
  execFileSync(process.execPath, [cli, ...args], {
    env: gitEnvironment,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// Capture and render the record for one pull request over exact refs.
function readRecord(base: string, head: string, declaration: string) {
  const out = path.join(root, "record");
  mkdirSync(out);
  const body = path.join(root, "body.md");
  writeFileSync(body, `## Behaviour changes\n\n${declaration}\n`);
  const capture = path.join(root, "capture.json");
  behaviorproof(
    "capture",
    "--cwd",
    cwd,
    "--base",
    base,
    "--head",
    head,
    "--pr-body-file",
    body,
    "--out",
    capture,
  );
  behaviorproof(
    "report",
    "--capture",
    capture,
    "--agent",
    "none",
    "--enforcement",
    "advisory",
    "--head-sha",
    head,
    "--out",
    out,
  );

  return readFileSync(path.join(out, "report.md"), "utf8");
}

try {
  mkdirSync(cwd);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Product test");
  git("config", "user.email", "product-test@example.invalid");
  put(
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
  );
  put("README.md", "A shop with no E2E tests yet.\n");
  const base = commit("shop without tests");
  put("e2e/payment.spec.ts", payment);
  const head = commit("add the card payment test");

  const record = readRecord(
    base,
    head,
    "- Given the guest is at checkout, when the guest pays by card, then the payment is confirmed.",
  );

  const heading = "### ✅ New behaviours proven by E2E — 1";
  assert.match(record, /^### ✅ New behaviours proven by E2E — 1$/m);

  const newBehaviours = record.slice(
    record.indexOf(heading),
    record.indexOf("<details>\n<summary>"),
  );

  assert.match(
    newBehaviours,
    /^- \*\*Given\*\* the guest is at checkout, \*\*when\*\* the guest pays by card, \*\*then\*\* the payment is confirmed\.\n {2}<sub>`e2e\/payment\.spec\.ts:2` — "a guest pays by card and sees the payment confirmed"/m,
  );
  process.stdout.write(
    `New behaviour record proof passed for fixture ${base}..${head}\n`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
