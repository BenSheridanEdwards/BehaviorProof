import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { extractTestFacts } from "../src/extract.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderReport } from "../src/report.js";
import type { CaptureArtifact } from "../src/types.js";
import { EMPTY_SCRIPT_TEST } from "../src/unread-evidence.js";

// #605: when BehaviorProof could not read the evidence, the record says so
// and makes no claim that depends on it. Each part has a control that reads
// the same evidence and keeps the claim.

const [first] = extractTestFacts(
  "e2e/account.spec.ts",
  `
  import { test, expect } from "@playwright/test";
  test("shows the account balance", async ({ page }) => {
    await page.goto("/account");
    await page.getByRole("button", { name: "Show balance" }).click();
    await expect(page.getByText("Balance")).toBeVisible();
  });
`,
);

const entry = {
  key: "account balance",
  feature: "Account",
  given: "the customer has an account",
  when: "the customer opens the balance",
  then: ["the balance appears"],
  testIds: [first!.id],
};

const capture: CaptureArtifact = {
  schemaVersion: 1,
  base: { ref: "base", tests: [first!], catalogue: [entry] },
  head: { ref: "head", tests: [first!], catalogue: [entry] },
  testChanges: [],
  prBody: "## Behaviour changes\n\nNone",
  diffs: [],
};

const declared: CaptureArtifact = {
  ...capture,
  prBody:
    "## Behaviour changes\n\n- Given an archived session exists, when its owner restores it, then it returns to the session list. Proof: There is no E2E test for this.",
};

const statement =
  "Declared behaviour “Given an archived session exists, when its owner restores it, then it returns to the session list.”";

function render(artifact: CaptureArtifact) {
  const report = createBehaviourReport(
    artifact,
    reviewDeterministically(artifact),
  );

  const markdown = renderReport(report);
  const lines = markdown.split("\n");

  return {
    report,
    markdown,
    headline: lines.find((line) => line.startsWith("**")) ?? "",
    caution: (markdown.split("> [!CAUTION]\n")[1]?.split("\n\n")[0] ?? "")
      .split("\n")
      .slice(1),
    counts: lines.find((line) => line.startsWith("- **Change counts:**")) ?? "",
  };
}

describe("head tests capture did not read", () => {
  // Capture reads no head test, so every base test in a changed test file
  // looks deleted.
  const read: CaptureArtifact = {
    ...declared,
    head: { ...declared.head, tests: [] },
    testChanges: [
      {
        path: first!.path,
        testId: first!.id,
        title: first!.title,
        status: "deleted",
      },
    ],
  };

  const capped: CaptureArtifact = {
    ...read,
    overCaps: [{ list: "headTestFiles", found: 3, cap: 2 }],
  };

  test("the record makes no proof claim about the head tests it did not read", () => {
    const { report, headline, caution, counts, markdown } = render(capped);

    assert.equal(
      headline,
      "**Behaviour change is not established: BehaviorProof could not read all the evidence.** · advisory",
    );
    assert.deepEqual(caution, [
      "> - The head ref has 3 test files to read, more than capture's cap of 2, so capture read none of them and this record cannot show the head's tests. Add folders that hold no E2E tests to ignore in .behaviorproof/config.json.",
    ]);
    assert.equal(counts, "- **Change counts:** **head tests not all read**");
    assert.doesNotMatch(markdown, /Changed tests/);
    assert.doesNotMatch(
      markdown,
      /no longer pinned|no longer proves|unpinned|Deleted test|nothing in the head suite|E2E evidence|E2E proof|not declared|undeclared|gap/,
    );
    assert.equal(report.hardFailure, true);
  });

  test("with the head tests read, the record says the test was deleted and the proof is missing", () => {
    const { headline, caution, counts, markdown } = render(read);

    assert.equal(
      headline,
      "**Behaviour changed: E2E tests prove 0 of 1 declared behaviour.** · advisory",
    );
    assert.ok(
      caution.includes(
        '> - **1 changed test not declared in the PR description:** "shows the account balance".',
      ),
      caution.join("\n"),
    );
    assert.ok(
      caution.some((line) =>
        line.startsWith(
          "> - Accepted catalogue behaviour account balance references E2E test ID(s) that no longer exist:",
        ),
      ),
      caution.join("\n"),
    );
    assert.ok(
      caution.includes(`> - ${statement} has no E2E proof.`),
      caution.join("\n"),
    );
    assert.equal(counts, "- **Change counts:** **1 behaviour unpinned**");
    assert.match(markdown, /^- \*\*Changed tests:\*\* 1$/m);
    assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
    assert.match(
      markdown,
      /^ {2}- Deleted test “.+” proved a behaviour that nothing in the head suite proves now\.$/m,
    );
    assert.match(
      markdown,
      /^ {2}- PR-declared behaviour “.+” lacks complete E2E evidence\.$/m,
    );
  });
});

describe("a changed test with a title capture could not read", () => {
  const dynamic: CaptureArtifact = {
    ...declared,
    head: {
      ...declared.head,
      unparsed: [
        {
          path: "e2e/restore.spec.ts",
          line: 3,
          reason: "dynamic test title",
          changed: true,
        },
      ],
    },
  };

  test("the declaration has no proof BehaviorProof could read", () => {
    const { headline, caution, markdown } = render(dynamic);

    assert.equal(
      headline,
      "**Behaviour change is not established: BehaviorProof could not read all the evidence.** · advisory",
    );
    assert.deepEqual(caution, [
      "> - **1 unread test file not declared in the PR description:** `e2e/restore.spec.ts`.",
      `> - ${statement} has no E2E proof BehaviorProof could read.`,
      "> The PR says: “There is no E2E test for this”.",
    ]);
    assert.match(
      markdown,
      /^ {2}- PR-declared behaviour “an archived session exists \/ its owner restores it” has no E2E proof BehaviorProof could read\.$/m,
    );
    assert.doesNotMatch(markdown, /lacks complete E2E evidence/);
  });

  test("with every changed test read, the declaration has no E2E proof", () => {
    const { headline, caution, markdown } = render(declared);

    assert.equal(
      headline,
      "**Behaviour change is not established: E2E tests prove 0 of 1 declared behaviour.** · advisory",
    );
    assert.deepEqual(caution, [
      `> - ${statement} has no E2E proof.`,
      "> The PR says: “There is no E2E test for this”.",
    ]);
    assert.match(
      markdown,
      /^ {2}- PR-declared behaviour “an archived session exists \/ its owner restores it” lacks complete E2E evidence\.$/m,
    );
  });
});

// The case beside a changed test capture could not read goes through capture:
// test/capture.test.ts, "a declaration a readable test checks in part".
describe("a declaration a readable test checks in part", () => {
  const [assertsOnly] = extractTestFacts(
    "e2e/archive.spec.ts",
    `
  import { test, expect } from "@playwright/test";
  test("an archived session returns to the session list when its owner restores it", async ({ page }) => {
    await expect(page.getByText("Session list")).toBeVisible();
  });
`,
  );

  const read: CaptureArtifact = {
    ...capture,
    base: { ref: "base", tests: [] },
    head: { ref: "head", tests: [assertsOnly!] },
    testChanges: [
      {
        path: assertsOnly!.path,
        testId: assertsOnly!.id,
        title: assertsOnly!.title,
        status: "added",
      },
    ],
    prBody: `## Behaviour changes\n\n- Given an archived session exists, when its owner restores it, then it returns to the session list. Proof: \`e2e/archive.spec.ts\` "${assertsOnly!.title}"\n\n## E2E support changes\n\n- e2e/restore.spec.ts`,
  };

  test("with every changed test read, the declaration has only partial E2E proof", () => {
    const { caution, markdown } = render(read);

    assert.ok(
      caution.includes(`> - ${statement} has only partial E2E proof.`),
      caution.join("\n"),
    );
    assert.match(
      markdown,
      /^ {2}- PR-declared behaviour “an archived session exists \/ its owner restores it” lacks complete E2E evidence\.$/m,
    );
  });
});

describe("a PR description too long to read", () => {
  const read: CaptureArtifact = {
    ...capture,
    prBody: "",
    testChanges: [
      {
        path: "e2e/helper.ts",
        testId: "file:e2e/helper.ts",
        title: "e2e/helper.ts",
        status: "modified",
      },
    ],
  };

  const helper: CaptureArtifact = {
    ...read,
    overCaps: [{ list: "prBody", found: 100_001, cap: 100_000 }],
  };

  test("a changed test helper is not called undeclared", () => {
    const { headline, caution, markdown } = render(helper);

    assert.equal(
      headline,
      "**Behaviour change is not established: BehaviorProof could not read the PR description.** · advisory",
    );
    assert.deepEqual(caution, [
      "> - The pull request description has 100,001 characters, more than the record's cap of 100,000, so capture left it out and this record cannot read what it declares. Shorten the description.",
    ]);
    assert.match(
      markdown,
      /^- `e2e\/helper\.ts` \(modified\) · declaration unread$/m,
    );
    assert.doesNotMatch(markdown, /undeclared/i);
  });

  test("report.json counts no declarations it could not read", () => {
    const { report } = render(helper);

    assert.equal(report.declarationProof?.descriptionUnread, true);
    assert.ok(!("declared" in report.declarationProof!), "no declared count");
    assert.ok(!("proven" in report.declarationProof!), "no proven count");
  });

  test("with the description read, report.json counts the declarations", () => {
    const { report } = render(read);

    assert.equal(report.declarationProof?.declared, 0);
    assert.equal(report.declarationProof?.proven, 0);
    assert.equal(report.declarationProof?.descriptionUnread, undefined);
  });

  test("with the description read, the changed test helper is undeclared", () => {
    const { caution, markdown } = render(read);

    assert.ok(
      caution.includes(
        "> - **1 test helper not declared in the PR description:** `e2e/helper.ts`.",
      ),
      caution.join("\n"),
    );
    assert.match(
      markdown,
      /^- `e2e\/helper\.ts` \(modified\) · \*\*undeclared\*\*$/m,
    );
  });
});

describe("a head catalogue capture could not read", () => {
  const uncatalogued: CaptureArtifact = {
    ...capture,
    base: { ref: "base", tests: [first!] },
    head: { ref: "head", tests: [first!] },
  };

  test("the record does not count behaviours missing from it", () => {
    const { headline, caution } = render({
      ...uncatalogued,
      refused: [{ ref: "head", file: "catalogue", reason: "not JSON" }],
    });

    assert.equal(
      headline,
      "**Behaviour change is not established: BehaviorProof could not read all the evidence.** · advisory",
    );
    assert.deepEqual(caution, [
      "> - The committed .behaviorproof/catalogue.json at the head ref is not a valid catalogue (not JSON), so capture left it out and this record cannot check the accepted behaviours against it.",
      "> - The accepted behaviour catalogue could not be read. Fix .behaviorproof/catalogue.json, or commit the one generated by this report.",
    ]);
  });

  test("with no catalogue committed, the record counts behaviours with no entry", () => {
    const { caution } = render(uncatalogued);

    assert.deepEqual(caution, [
      "> - The behaviour catalogue is missing or empty: 1 tested behaviour has no entry. Commit .behaviorproof/catalogue.json generated by this report.",
    ]);
  });
});

describe("an accepted catalogue the head no longer has", () => {
  const emptied: CaptureArtifact = {
    ...capture,
    head: { ref: "head", tests: [first!] },
  };

  test("a head catalogue capture could not read is not called removed", () => {
    const { caution, markdown } = render({
      ...emptied,
      refused: [{ ref: "head", file: "catalogue", reason: "not JSON" }],
    });

    assert.deepEqual(caution, [
      "> - The committed .behaviorproof/catalogue.json at the head ref is not a valid catalogue (not JSON), so capture left it out and this record cannot check the accepted behaviours against it.",
      "> - The accepted behaviour catalogue could not be read. Fix .behaviorproof/catalogue.json, or commit the one generated by this report.",
    ]);
    assert.doesNotMatch(markdown, /removed|added/i);
  });

  test("a head catalogue the pull request emptied is called removed", () => {
    const { caution, markdown } = render(emptied);

    assert.deepEqual(caution, [
      "> - The accepted behaviour catalogue was removed or emptied by this pull request: 1 tested behaviour has no entry. Restore .behaviorproof/catalogue.json, or commit the one generated by this report.",
    ]);
    assert.match(markdown, /^\*\*Accepted behaviours:\*\* 1 removed$/m);
    assert.match(
      markdown,
      /Accepted behaviour account balance was removed from the committed catalogue/,
    );
  });
});

describe("an accepted test whose title capture could not read in the same file", () => {
  // The title became dynamic, so capture lists the base test as deleted and
  // the head file has an unread entry.
  const retitled = (unreadPath: string): CaptureArtifact => ({
    ...capture,
    head: {
      ...capture.head,
      tests: [],
      unparsed: [
        {
          path: unreadPath,
          line: 3,
          reason: "dynamic test title",
          changed: true,
        },
      ],
    },
    testChanges: [
      {
        path: first!.path,
        testId: first!.id,
        title: first!.title,
        status: "deleted",
      },
    ],
    prBody:
      "## Behaviour changes\n\nNone\n\n## E2E support changes\n\n- e2e/account.spec.ts e2e/other.spec.ts",
  });

  test("its catalogue ID is unread, not gone, and its behaviour is still pinned", () => {
    const { caution, markdown } = render(retitled(first!.path));

    assert.deepEqual(caution, [
      `> - Accepted catalogue behaviour account balance references E2E test ID(s) in test files BehaviorProof could not read: ${first!.id}.`,
    ]);
    assert.doesNotMatch(
      markdown,
      /no longer exist|no longer pinned|no longer proves|unpinned|Deleted test|Changed tests/,
    );
  });

  test("its change counts say the head tests were not all read, not that nothing changed", () => {
    // Capture marks no dynamic title as a changed entry.
    const unmarked = retitled(first!.path);

    const { counts } = render({
      ...unmarked,
      head: {
        ...unmarked.head,
        unparsed: [
          { path: first!.path, line: 3, reason: "dynamic test title" },
        ],
      },
    });

    assert.equal(counts, "- **Change counts:** **head tests not all read**");
  });

  test("with the unread title in another file, its catalogue ID no longer exists", () => {
    const { caution, markdown } = render(retitled("e2e/other.spec.ts"));

    assert.ok(
      caution.includes(
        `> - Accepted catalogue behaviour account balance references E2E test ID(s) that no longer exist: ${first!.id}.`,
      ),
      caution.join("\n"),
    );
    assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
  });

  test("with a script in the same file that capture read and found checks nothing, its catalogue ID no longer exists", () => {
    const emptied = retitled(first!.path);

    const { caution, markdown } = render({
      ...emptied,
      head: {
        ...emptied.head,
        unparsed: [{ path: first!.path, line: 1, reason: EMPTY_SCRIPT_TEST }],
      },
    });

    assert.ok(
      caution.includes(
        `> - Accepted catalogue behaviour account balance references E2E test ID(s) that no longer exist: ${first!.id}.`,
      ),
      caution.join("\n"),
    );
    assert.match(markdown, /^### ❌ Behaviours no longer pinned — 1$/m);
  });
});

describe("a spec compared with evidence capture did not read", () => {
  const specified: CaptureArtifact = {
    ...capture,
    head: {
      ...capture.head,
      tests: [],
      specs: [
        {
          key: "account balance",
          feature: "Account",
          given: "the customer has an account",
          when: "the customer opens the balance",
          then: ["the balance appears"],
          path: ".behaviorproof/specs/account.md",
          line: 5,
        },
      ],
    },
  };

  const unreadTitleIn = (path: string): CaptureArtifact => ({
    ...specified,
    head: {
      ...specified.head,
      unparsed: [{ path, line: 3, reason: "dynamic test title" }],
    },
  });

  const notCompared = (artifact: CaptureArtifact, because: string) => {
    const { report, markdown } = render(artifact);

    assert.ok(
      markdown.includes(
        `- **Spec:** 1 stated behaviour not compared, because BehaviorProof could not read ${because}\n`,
      ),
      markdown,
    );
    assert.doesNotMatch(markdown, /stated but not proven|spec coverage/);
    assert.equal(report.spec?.entries, 1);
    assert.equal(report.spec?.unproven.length, 0);
    assert.ok(!("proven" in report.spec!), "report.json has no proven count");
    assert.ok(!("coverage" in report.spec!), "report.json has no coverage");

    return report.spec!;
  };

  test("the spec is not compared with head tests capture left out", () => {
    const spec = notCompared(
      {
        ...specified,
        overCaps: [{ list: "headTestFiles", found: 3, cap: 2 }],
      },
      "all the head tests",
    );

    assert.equal(spec.notCompared, "head tests");
  });

  test("the spec is not compared with a head catalogue capture could not read", () => {
    const spec = notCompared(
      {
        ...specified,
        head: { ref: "head", tests: [first!], specs: specified.head.specs! },
        refused: [{ ref: "head", file: "catalogue", reason: "not JSON" }],
      },
      "the head catalogue",
    );

    assert.equal(spec.notCompared, "head catalogue");
  });

  test("the spec is not compared when an accepted test's title became unreadable", () => {
    const spec = notCompared(
      unreadTitleIn(first!.path),
      "every test the catalogue names",
    );

    assert.equal(spec.notCompared, "catalogue tests");
  });

  test("with the head tests read, the spec counts the behaviour as not proven", () => {
    const { report, markdown } = render(specified);

    assert.match(markdown, /^### 📋 Behaviours stated but not proven — 1$/m);
    assert.match(
      markdown,
      /^- \*\*Spec:\*\* 0 of 1 stated behaviour proven · 0% spec coverage/m,
    );
    assert.equal(report.spec?.proven, 0);
    assert.equal(report.spec?.coverage, 0);
    assert.equal(report.spec?.notCompared, undefined);
  });

  test("with the unreadable title in another file, the spec is compared", () => {
    const { markdown } = render(unreadTitleIn("e2e/other.spec.ts"));

    assert.match(
      markdown,
      /^- \*\*Spec:\*\* 0 of 1 stated behaviour proven · 0% spec coverage/m,
    );
  });
});

describe("a base catalogue capture could not read", () => {
  const repaired: CaptureArtifact = {
    ...capture,
    base: { ref: "base", tests: [first!] },
  };

  test("the head's entries are not called added", () => {
    const { markdown } = render({
      ...repaired,
      refused: [{ ref: "base", file: "catalogue", reason: "not JSON" }],
    });

    assert.match(
      markdown,
      /The committed \.behaviorproof\/catalogue\.json at the base ref is not a valid catalogue/,
    );
    assert.doesNotMatch(markdown, /Accepted behaviours|added/);
  });

  test("with no base catalogue committed, the head's entries are added", () => {
    const { markdown } = render(repaired);

    assert.match(markdown, /^\*\*Accepted behaviours:\*\* 1 added$/m);
  });
});

describe("tested behaviours with no entry in a head catalogue", () => {
  const uncatalogued: CaptureArtifact = {
    ...capture,
    base: { ref: "base", tests: [first!] },
    head: { ref: "head", tests: [first!] },
  };

  test("report.json lists none when capture could not read the head catalogue", () => {
    const { report } = render({
      ...uncatalogued,
      refused: [{ ref: "head", file: "catalogue", reason: "not JSON" }],
    });

    assert.equal(report.uncatalogued, undefined);
  });

  test("report.json lists them when no head catalogue is committed", () => {
    const { report } = render(uncatalogued);

    assert.deepEqual(
      report.uncatalogued?.map(({ title }) => title),
      [first!.title],
    );
  });
});
