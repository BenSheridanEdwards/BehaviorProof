// A deleted E2E test shows as a behaviour the suite no longer pins.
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

const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-lost-record-"));
const cwd = path.join(root, "shop");

const payment = (
  message: string,
) => `import {test,expect} from '@playwright/test';
test('a guest pays by card and sees the payment confirmed', async ({page}) => {
  await page.goto('/checkout');
  await page.getByRole('button',{name:'Pay'}).click();
  await expect(page.getByText('${message}')).toBeVisible();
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

let sequence = 0;

// Capture one pull request over exact refs, with its description.
function capture(base: string, head: string, declaration: string) {
  const out = path.join(root, `record-${sequence++}`);
  mkdirSync(out);
  const body = path.join(out, "body.md");
  writeFileSync(body, `## Behaviour changes\n\n${declaration}\n`);
  const file = path.join(out, "capture.json");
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
    file,
  );

  return { out, file };
}

// The ID capture gives the one test at this commit, for the accepted catalogue.
function testId(base: string, head: string) {
  const artifact: { head: { tests: { id: string }[] } } = JSON.parse(
    readFileSync(capture(base, head, "None").file, "utf8"),
  );

  return artifact.head.tests[0]!.id;
}

// Render the record a reviewer reads for one pull request.
function readRecord(base: string, head: string, declaration: string) {
  const { out, file } = capture(base, head, declaration);
  behaviorproof(
    "report",
    "--capture",
    file,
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

function acceptedShop() {
  mkdirSync(cwd);
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Product test");
  git("config", "user.email", "product-test@example.invalid");
  put(
    ".behaviorproof/config.json",
    JSON.stringify({ playwrightImports: ["@playwright/test"] }),
  );
  put("src/payment.ts", "export const provider = 'card';\n");
  const empty = commit("shop without tests");
  put("e2e/payment.spec.ts", payment("Payment complete"));
  const tested = commit("add the card payment test");
  put(
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      {
        key: "card-payment",
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays by card",
        then: ["the payment is confirmed"],
        testIds: [testId(empty, tested)],
      },
    ]),
  );

  return commit("accept the card payment wording");
}

try {
  const base = acceptedShop();
  git("rm", "-q", "e2e/payment.spec.ts");
  const head = commit("delete the card payment test");
  const record = readRecord(base, head, "None");
  const heading = "### ❌ Behaviours no longer pinned — 1";
  assert.match(record, /^### ❌ Behaviours no longer pinned — 1$/m);

  const noLongerPinned = record.slice(
    record.indexOf(heading),
    record.indexOf("<details>\n<summary>"),
  );

  assert.match(
    noLongerPinned,
    /^- The suite no longer proves: \*\*given\*\* the guest is at checkout, \*\*when\*\* the guest pays by card, \*\*then\*\* the payment is confirmed\.\n {2}<sub>`e2e\/payment\.spec\.ts:2` — "a guest pays by card and sees the payment confirmed"/m,
  );
  process.stdout.write(
    `Lost behaviour record proof passed for fixture ${base}..${head}\n`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
