// A changed E2E test shows what it checked before and checks now, and whether the PR declared it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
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

const root = mkdtempSync(path.join(tmpdir(), "behaviorproof-changed-record-"));
const cwd = path.join(root, "shop");

const payment = (
  message: string,
  paypal?: string,
) => `import {test,expect} from '@playwright/test';
test('a guest pays by card and sees the payment confirmed', async ({page}) => {
  await page.goto('/checkout');
  await page.getByRole('button',{name:'Pay'}).click();
  await expect(page.getByText('${message}')).toBeVisible();
});
${
  paypal
    ? `test('a guest pays by paypal and sees the payment confirmed', async ({page}) => {
  await page.goto('/checkout');
  await page.getByRole('button',{name:'Pay with PayPal'}).click();
  await expect(page.getByText('${paypal}')).toBeVisible();
});
`
    : ""
}`;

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

// The ID capture gives a test at this commit, for the accepted catalogue.
function testId(base: string, head: string, title = "by card") {
  const artifact: { head: { tests: { id: string; title: string }[] } } =
    JSON.parse(readFileSync(capture(base, head, "None").file, "utf8"));

  return artifact.head.tests.find((test) => test.title.includes(title))!.id;
}

// The entry for one changed test, up to its folded diff.
function entryFor(record: string, title: string) {
  const start = record.indexOf(`- **"${title}"**`);

  return record.slice(start, record.indexOf("<details>", start));
}

// A second accepted test, then two PRs that change both tests: one declares
// only the PayPal change, the other declares one sentence that covers both.
function twoTestRecords(from: string) {
  put("e2e/payment.spec.ts", payment("Payment received", "PayPal sent"));
  const added = commit("add the PayPal payment test");
  const card = testId(from, added);

  put(
    ".behaviorproof/catalogue.json",
    JSON.stringify([
      {
        key: "card-payment",
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays by card",
        then: ["the payment is confirmed"],
        testIds: [card],
      },
      {
        key: "paypal-payment",
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays by paypal",
        then: ["the payment is confirmed"],
        testIds: [testId(from, added, "by paypal")],
      },
    ]),
  );
  const base = commit("accept the PayPal payment wording");
  put("e2e/payment.spec.ts", payment("Payment taken", "PayPal received"));
  const head = commit("change both confirmation messages");
  const paypalOnly = readRecord(base, head, `- ${PAYPAL}`);

  git("checkout", "-q", base);
  put("e2e/payment.spec.ts", payment("Payment taken", "Payment taken"));
  const same = commit("show one confirmation message for both");
  const both = readRecord(base, same, `- ${BOTH}`);

  // The PayPal test already says what the sentence says; only the card
  // test changes. An untouched test never outmatches a changed one, so the
  // card change reads declared: a known limit (ADR 0025).
  git("checkout", "-q", base);
  put("e2e/payment.spec.ts", payment("Payment received", "PayPal received"));
  const paypalDone = commit("the PayPal test already checks PayPal received");
  put("e2e/payment.spec.ts", payment("Payment taken", "PayPal received"));
  const cardOnly = commit("change only the card confirmation message");

  return {
    paypalOnly,
    both,
    paypalOnlyRefs: [base, head] as const,
    untouchedPaypal: [paypalDone, cardOnly] as const,
    signedIn: [
      // An untouched saved-card test says every word of the sentence.
      signedInRefs(base, {
        "e2e/saved-card.spec.ts": [
          payTest(SAVED_CARD, "/checkout", "Payment taken"),
          payTest(SAVED_CARD, "/checkout", "Payment taken"),
        ],
      }),
      // A changed mobile twin has "signed-in" in its title.
      signedInRefs(base, {
        "e2e/mobile.spec.ts": [
          payTest(MOBILE_CARD, "/checkout", "Payment received"),
          payTest(MOBILE_CARD, "/checkout", "Payment taken"),
        ],
      }),
      // A changed twin opens /signed-in/checkout.
      signedInRefs(base, {
        "e2e/mobile/payment.spec.ts": [
          payTest(CARD_TITLE, "/signed-in/checkout", "Payment received"),
          payTest(CARD_TITLE, "/signed-in/checkout", "Payment taken"),
        ],
      }),
    ] as const,
  };
}

const CARD_TITLE = "a guest pays by card and sees the payment confirmed";

const SAVED_CARD =
  "a signed-in guest pays by saved card and sees the payment taken";

const MOBILE_CARD =
  "on mobile, a signed-in guest pays by card and sees the payment confirmed";

const SIGNED_IN =
  'Given the guest is signed in, when the guest pays by card, then they see "Payment taken".';

const payTest = (title: string, url: string, message: string) =>
  `import {test,expect} from '@playwright/test';
test('${title}', async ({page}) => {
  await page.goto('${url}');
  await page.getByRole('button',{name:'Pay'}).click();
  await expect(page.getByText('${message}')).toBeVisible();
});
`;

// Accept every test at this commit, each with its own wording.
function acceptEveryTest(from: string, at: string) {
  const artifact: { head: { tests: { id: string }[] } } = JSON.parse(
    readFileSync(capture(from, at, "None").file, "utf8"),
  );

  put(
    ".behaviorproof/catalogue.json",
    JSON.stringify(
      artifact.head.tests.map((test, index) => ({
        key: `payment-${index}`,
        feature: "Checkout",
        given: "the guest is at checkout",
        when: "the guest pays",
        then: [`confirmation ${index} is shown`],
        testIds: [test.id],
      })),
    ),
  );

  return commit("accept every test");
}

// From the accepted card and PayPal tests: add files at their base source,
// accept every test, then change the card test and each file to its head
// source. The card sentence's Given has "signed in"; only these files say it.
function signedInRefs(
  from: string,
  files: Record<string, readonly [string, string]>,
) {
  git("checkout", "-q", from);

  for (const [file, [before]] of Object.entries(files)) put(file, before);
  const accepted = acceptEveryTest(from, commit("add the other card tests"));

  put("e2e/payment.spec.ts", payment("Payment taken", "PayPal sent"));

  for (const [file, [, after]] of Object.entries(files)) put(file, after);

  return [accepted, commit("change the card confirmation message")] as const;
}

const BOTH =
  'Given the guest is at checkout, when the guest pays by card or by paypal, then they see "Payment taken".';

const PAYPAL =
  'Given the guest is at checkout, when the guest pays by paypal, then they see "PayPal received".';

// Render the record a reviewer reads for one pull request.
function readRecord(base: string, head: string, declaration: string) {
  return recordIn(base, head, declaration, "advisory").record;
}

// The record and the report command's exit status in one enforcement mode.
function recordIn(
  base: string,
  head: string,
  declaration: string,
  enforcement: "advisory" | "blocking",
) {
  const { out, file } = capture(base, head, declaration);

  const { status } = spawnSync(
    process.execPath,
    [
      cli,
      "report",
      "--capture",
      file,
      "--agent",
      "none",
      "--enforcement",
      enforcement,
      "--head-sha",
      head,
      "--out",
      out,
    ],
    { env: gitEnvironment, stdio: ["ignore", "pipe", "pipe"] },
  );

  return { record: readFileSync(path.join(out, "report.md"), "utf8"), status };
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
  put("e2e/payment.spec.ts", payment("Payment received"));
  const head = commit("check the new confirmation message");
  const undeclared = readRecord(base, head, "None");

  const declaration =
    "Given the guest is at checkout, when the guest pays by card, then the page says the payment was received.";

  const declared = readRecord(base, head, `- ${declaration}`);

  assert.match(undeclared, /^### ⚠️ Behaviour intent changes — 1$/m);
  assert.match(declared, /^### 🔁 Behaviour intent changes — 1$/m);

  // BehaviorProof read this Playwright test and did not run it, so a failing
  // run would give the same record. Right under the opening line, declared
  // or not, the record says so.
  for (const record of [declared, undeclared])
    assert.match(
      record,
      /^\*\*Behaviour changed[^\n]*\n\n_Proof is read from the test code\. BehaviorProof did not run the tests: check that your own test run passes\._\n/m,
    );
  assert.match(
    undeclared,
    /^- \*\*"a guest pays by card and sees the payment confirmed"\*\* · changed · \*\*undeclared\*\* · /m,
  );
  assert.match(
    undeclared,
    /^ {2}- \*\*Was:\*\* Given the guest is at checkout, when the guest pays by card, then the payment is confirmed\.$/m,
  );
  assert.match(
    undeclared,
    /^ {2}- \*\*Now:\*\* .+, then the "Payment received" text is visible\.$/m,
  );
  assert.ok(
    undeclared.includes(
      "\n  - The test proves something different under the same title, and the pull request does not say so.\n",
    ),
  );
  assert.match(
    declared,
    /^- \*\*"a guest pays by card and sees the payment confirmed"\*\* · changed · declared · /m,
  );
  assert.ok(
    declared.includes(
      "\n  - **Was:** Given the guest is at checkout, when the guest pays by card, then the payment is confirmed.\n",
    ),
  );
  assert.ok(declared.includes(`\n  - **Now:** ${declaration}\n`));
  assert.ok(
    declared.includes(
      '\n  - − no longer proves: the "Payment complete" text is visible\n',
    ),
  );
  assert.ok(
    declared.includes(
      '\n  - \\+ now proves: the "Payment received" text is visible\n',
    ),
  );
  // The − and + lines say it; no sentence repeats them.
  assert.ok(!declared.includes("proves something different"));

  for (const record of [declared, undeclared])
    assert.doesNotMatch(record, /P8|one title, one contract/);
  assert.doesNotMatch(declared, /under the same title|does not say so/);

  // Two changed tests, one declared: the badge follows the declaration the
  // gate matched to each test, never a looser word match.
  const {
    paypalOnly: two,
    both,
    paypalOnlyRefs,
    untouchedPaypal,
    signedIn,
  } = twoTestRecords(head);

  const card = entryFor(
    two,
    "a guest pays by card and sees the payment confirmed",
  );

  const paypal = entryFor(
    two,
    "a guest pays by paypal and sees the payment confirmed",
  );

  assert.match(two, /^### ⚠️ Behaviour intent changes — 2$/m);
  assert.match(
    card,
    /^- \*\*"a guest pays by card[^"]*"\*\* · changed · \*\*undeclared\*\* · /,
  );
  assert.ok(
    card.includes(
      "\n  - The test proves something different under the same title, and the pull request does not say so.\n",
    ),
  );
  assert.doesNotMatch(card, /paypal|PayPal/);
  assert.match(
    paypal,
    /^- \*\*"a guest pays by paypal[^"]*"\*\* · changed · declared · /,
  );
  assert.ok(paypal.includes(`\n  - **Now:** ${PAYPAL}\n`));

  // One sentence that names both changes declares both of them, so the
  // section carries no warning sign.
  assert.match(both, /^### 🔁 Behaviour intent changes — 2$/m);

  for (const method of ["card", "paypal"])
    assert.match(
      both,
      new RegExp(
        `^- \\*\\*"a guest pays by ${method} and sees the payment confirmed"\\*\\* · changed · declared · `,
        "m",
      ),
    );
  assert.doesNotMatch(both, /undeclared|does not say so|not declared in/i);

  // The gate reads the same rule as the badge. When both tests change and
  // only the PayPal change is declared, the caution names the card change
  // and blocking mode cannot approve it; advisory mode still exits 0.
  {
    const [from, to] = paypalOnlyRefs;
    const advisory = recordIn(from, to, `- ${PAYPAL}`, "advisory");
    const blocking = recordIn(from, to, `- ${PAYPAL}`, "blocking");

    for (const { record } of [advisory, blocking]) {
      assert.ok(
        record.includes(
          '\n> - **1 changed test not declared in the PR description:** "a guest pays by card and sees the payment confirmed".\n',
        ),
        record,
      );
      assert.match(
        record,
        /^- \*\*"a guest pays by card[^"]*"\*\* · changed · \*\*undeclared\*\* · /m,
      );
    }

    assert.equal(advisory.status, 0);
    assert.match(advisory.record, /^\*\*.*\*\* · advisory$/m);
    assert.equal(blocking.status, 1);
    assert.match(
      blocking.record,
      /^\*\*.*\*\* · blocking: cannot be approved until repaired$/m,
    );
  }

  // A change the sentence plainly declares never reads undeclared or fails:
  // not beside an untouched test that says more of the sentence, and not
  // beside a changed twin whose extra word is only in the sentence's Given.
  for (const [[from, to], body] of [
    [untouchedPaypal, PAYPAL],
    ...signedIn.map((refs) => [refs, SIGNED_IN] as const),
  ] as const) {
    const advisory = recordIn(from, to, `- ${body}`, "advisory");
    const blocking = recordIn(from, to, `- ${body}`, "blocking");

    for (const { record } of [advisory, blocking]) {
      assert.doesNotMatch(record, /undeclared|not declared in the PR/, record);
      assert.match(
        record,
        /^- \*\*"a guest pays by card[^"]*"\*\* · changed · declared · /m,
      );
    }

    assert.equal(advisory.status, 0);
    assert.equal(blocking.status, 1);
    assert.match(
      blocking.record,
      /^\*\*.*\*\* · blocking: waiting for approval$/m,
    );
  }

  process.stdout.write(
    `Changed behaviour record proof passed for fixture ${base}..${head}\n`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
