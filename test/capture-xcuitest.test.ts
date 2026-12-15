import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, vi, type TestContext } from "vitest";

import { parseCaptureArtifact, parseConfig } from "../src/artifact.js";
import {
  CAPTURE_LIMITS,
  captureRepository,
  captureSuite,
} from "../src/capture.js";
import { compareTestContract } from "../src/contract.js";
import { reviewDeterministically } from "../src/deterministic-reviewer.js";
import { createBehaviourReport } from "../src/policy.js";
import { renderInventory } from "../src/inventory.js";
import { renderReport } from "../src/report.js";
import { commitStatusDescription } from "../src/github-report.js";

import { SwiftBlocks } from "../src/xcuitest-blocks.js";
import * as scanner from "../src/xcuitest-scan.js";

const PATH = "AppUITests/ReadingUITests.swift";

const FIXTURE = readFileSync(
  new URL("./fixtures/xcuitest/ReadingUITests.swift", import.meta.url),
  "utf8",
);

const CONFIG = { xcuitest: true };

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function write(cwd: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  }
}

function repository(
  t: TestContext,
  files: Record<string, string>,
  config: string | null = JSON.stringify(CONFIG),
): string {
  const cwd = mkdtempSync(path.join(tmpdir(), "behaviorproof-xcuitest-"));
  t.onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  git(cwd, "init", "-b", "main");
  git(cwd, "config", "user.name", "Test");
  git(cwd, "config", "user.email", "test@example.com");
  write(cwd, {
    ...(config === null ? {} : { ".behaviorproof/config.json": config }),
    ...files,
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "base");
  git(cwd, "switch", "-c", "feature");

  return cwd;
}

function capture(cwd: string, files: Record<string, string>) {
  write(cwd, files);
  git(cwd, "add", "-A");
  git(cwd, "commit", "-m", "head");

  return captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });
}

// The CPU time this process spends on `work`, in milliseconds. Capture reads
// git objects in child processes, which this leaves out, and other work on a
// busy machine does not add to it. Wall-clock time counts both.
function cpuTime<T>(work: () => T) {
  const before = process.cpuUsage();
  const result = work();
  const used = process.cpuUsage(before);

  return { result, ms: (used.user + used.system) / 1000 };
}

const simple = (body: string, extra = "") => `import XCTest
class ReadingUITests: XCTestCase {
    func testReadsText() throws {
        let app = XCUIApplication()
        ${body}
    }
    ${extra}
}
`;

function captureCli(cwd: string) {
  const output = path.join(cwd, ".git", "capture.json");

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "src/cli.ts",
      "capture",
      "--cwd",
      cwd,
      "--base",
      "HEAD",
      "--head",
      "HEAD",
      "--out",
      output,
    ],
    { encoding: "utf8" },
  );

  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);

  return parseCaptureArtifact(JSON.parse(readFileSync(output, "utf8"))).head;
}

test("Swift CLI matches helper overloads by ordered labels and count without guessing types", (t) => {
  const helpers = `func check(_ text: String) { XCTAssertTrue(app.staticTexts[text].exists) }
    func check(_ text: String, gone: Bool) { XCTAssertFalse(app.staticTexts[text].exists) }
    func check(named text: String) { XCTAssertTrue(app.buttons[text].exists) }
    func check(_ value: Int) { XCTAssertTrue(app.staticTexts["Wrong"].exists) }`;

  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      func testAmbiguous() { check("X") }
      func testCount() { check("X", gone: true) }
      func testLabel() { check(named: "Y") }
      func testMissing() { check("X", other: true) }
      func testExtension() { verify("E") }
      func testRobot() { let r = Robot(); r.verify("R") }
      func testFree() { prove("F") }
      func testDefaultAmbiguous() { defaultCheck("D") }
      func testOrder() { ordered(second: "S", first: "F") }
      func ordered(first: String, second: String) { XCTAssertTrue(app.staticTexts["Wrong order"].exists) }
      func ordered(second: String, first: String) { XCTAssertTrue(app.staticTexts[first].exists) }
      func defaultCheck(_ text: String) { XCTAssertTrue(app.staticTexts[text].exists) }
      func defaultCheck(_ text: String, gone: Bool = false) { XCTAssertFalse(app.staticTexts[text].exists) }
      ${helpers}
    }
    extension ReadingUITests {
      func verify(_ text: String) { XCTAssertTrue(app.staticTexts[text].exists) }
      func verify(_ text: String, gone: Bool) { XCTAssertFalse(app.staticTexts[text].exists) }
    }
    struct Robot {
      func verify(_ text: String) { XCTAssertTrue(app.staticTexts[text].exists) }
      func verify(_ text: String, gone: Bool) { XCTAssertFalse(app.staticTexts[text].exists) }
    }
    func prove(_ text: String) { XCTAssertTrue(app.staticTexts[text].exists) }
    func prove(_ text: String, gone: Bool) { XCTAssertFalse(app.staticTexts[text].exists) }`,
  });

  const suite = captureCli(cwd);
  assert.deepEqual(suite.unparsed, []);
  assert.deepEqual(
    suite.tests.map(({ expectations }) => expectations),
    [
      [],
      ['the "X" text is not shown'],
      ['the "Y" button is shown'],
      [],
      ['the "E" text is shown'],
      ['the "R" text is shown'],
      ['the "F" text is shown'],
      [],
      ['the "F" text is shown'],
    ],
  );

  for (const at of [0, 3, 7]) {
    assert.match(
      JSON.stringify(suite.tests[at]?.readability),
      /no outcome could be read/,
    );
  }
});

test("Swift CLI keeps custom waits and unknown waitFor helpers distinct from XCTest waits", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      func testSeconds() { wait(for: 2) }
      func testElement() { wait(for: app.buttons["x"]) }
      func testExternal() { waitForElementToAppear(app.buttons["Save"]) }
      func testHome() { waitForHome(app) }
      func testHittable() { app.buttons["x"].waitForHittable() }
      func testApp() { app.waitForHome() }
      func testReal() { wait(for: [e], timeout: 2) }
      func testBare() { app.buttons["x"].waitForExistence(timeout: 2) }
    }`,
    "AppUITests/Helpers.swift": `func waitForHome(_ app: XCUIApplication) {}
      func waitForElementToAppear(_ element: XCUIElement) {}`,
    "AppUITests/CustomUITests.swift": `class CustomUITests: XCTestCase {
      func testCustom() { wait(for: [e], timeout: 2) }
      func testCustomSeconds() { wait(for: 2) }
      func wait(for seconds: TimeInterval) {}
      func wait(for values: [XCTestExpectation], timeout: TimeInterval) {}
    }`,
  });

  const suite = captureCli(cwd);
  assert.deepEqual(suite.unparsed, []);
  const real = suite.tests.find(({ title }) => title === "real")!;
  assert.deepEqual(real.expectations, ["expectations are fulfilled"]);

  for (const fact of suite.tests.filter(
    ({ title }) =>
      !["real", "bare", "custom", "custom seconds"].includes(title),
  )) {
    assert.deepEqual(fact.expectations, []);
    assert.match(JSON.stringify(fact.readability), /no outcome could be read/);
    assert.doesNotMatch(JSON.stringify(fact.readability), /asserts nothing/);
  }

  for (const custom of suite.tests.filter(({ title }) =>
    title.startsWith("custom"),
  )) {
    assert.deepEqual(custom.expectations, []);
    assert.deepEqual(custom.assertions, []);
    assert.match(JSON.stringify(custom.readability), /asserts nothing/);
  }

  assert.match(
    JSON.stringify(
      suite.tests.find(({ title }) => title === "bare")?.readability,
    ),
    /asserts nothing/,
  );
});

test("Swift CLI recognises element key-path waits and rejects indexed expectation arrays", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(String.raw`app.buttons["Save"].wait(for: \.isHittable, toEqual: true, timeout: 2)
      wait(for: [e][0], timeout: 2)`),
    "StateUITests.swift": simple(
      String.raw`app.buttons["Save"].wait(for: \.isEnabled, toEqual: true, timeout: 2)`,
    ),
  });

  const suite = captureCli(cwd);
  assert.deepEqual(suite.unparsed, []);
  assert.deepEqual(suite.tests[0]?.expectations, []);
  assert.match(
    JSON.stringify(suite.tests[0]?.readability),
    /no outcome could be read/,
  );
  assert.deepEqual(suite.tests[1]?.steps, ['wait for the "Save" button']);
  assert.match(JSON.stringify(suite.tests[1]?.readability), /asserts nothing/);
});

test("Swift CLI continues standalone control keywords and multiline ternary values", (t) => {
  const headers = [
    'guard\napp.buttons["a"].exists\nelse',
    'if\napp.buttons["a"].exists',
    'while\napp.buttons["a"].exists',
    "for\nitem in rows",
    "switch\nmode",
  ];

  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      ${headers
        .map(
          (header, at) => `func testControl${at}() {
        ${header} { ${at === 4 ? 'case .done: XCTAssertTrue(app.buttons["b"].exists); return; default: return' : "return"} }
        XCTAssertTrue(app.buttons["b"].exists)
      }`,
        )
        .join("\n")}
      func testTernary() {
        let shown = flag
          ? app.buttons["a"].exists
          : app.buttons["b"].exists
        XCTAssertTrue(shown)
      }
    }`,
  });

  const suite = captureCli(cwd);
  assert.deepEqual(suite.unparsed, []);

  for (const fact of suite.tests.slice(0, 5)) {
    assert.deepEqual(
      fact.expectations,
      ['the "b" button may be shown'],
      fact.title,
    );
  }

  assert.doesNotMatch(
    JSON.stringify(suite.tests[5]?.expectations),
    /`flag` is true/,
  );
  assert.equal(suite.tests[5]?.expectations.length, 1);
  assert.match(suite.tests[5]!.expectations[0]!, /flag.*a.*b/);
});

test("Swift CLI bounds chained statements while preserving other tests and files", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      func testBefore() { XCTAssertTrue(app.buttons["Before"].exists) }
${[1000, 3000, 30_000].map((count) => `func testChain${count}() { app${".a()".repeat(count)} }`).join("\n")}
      func testAfter() { XCTAssertTrue(app.buttons["After"].exists) }
    }`,
    "OtherUITests.swift": simple('XCTAssertTrue(app.buttons["Other"].exists)'),
  });

  const suite = captureCli(cwd);
  assert.deepEqual(
    suite.tests.map(({ expectations }) => expectations),
    [
      ['the "Before" button is shown'],
      ['the "After" button is shown'],
      ['the "Other" button is shown'],
    ],
  );
  assert.equal(suite.unparsed?.length, 3);

  for (const entry of suite.unparsed!) {
    assert.match(entry.reason, /statement.*read bound/);
    assert.equal(entry.scope?.kind, "tests");
    assert.equal(entry.scope?.testIds?.length, 1);
  }
});

test("Swift CLI expires saved element states after actions and ignores known protocol conformances", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase, Sendable {
      ${["isEnabled", "isHittable", "isSelected"]
        .map(
          (state) => `func test${state}() {
        let saved = app.buttons["x"].${state}
        app.buttons["y"].tap()
        XCTAssertTrue(saved)
      }`,
        )
        .join("\n")}
      func testDirect() {
        let saved = app.buttons["x"].isEnabled
        XCTAssertTrue(saved)
      }
    }
    class DerivedUITests: ReadingUITests, @unchecked Sendable {}`,
  });

  const suite = captureCli(cwd);
  assert.deepEqual(suite.unparsed, []);
  assert.equal(suite.tests.length, 8);

  for (const fact of suite.tests.filter(({ title }) => title !== "direct")) {
    assert.deepEqual(fact.expectations, ["`saved` is true"]);
  }

  for (const fact of suite.tests.filter(({ title }) => title === "direct")) {
    assert.deepEqual(fact.expectations, [
      '`app.buttons["x"].isEnabled` is true',
    ]);
  }
});

test("Swift expectation waits assert fulfillment and discarded element waits only wait", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      func testLegacy() { expectation(for: p, evaluatedWith: app.buttons["S"], handler: nil); waitForExpectations(timeout: 5) }
      func testWait() { wait(for: [e], timeout: 5) }
      func testAsync() async { await fulfillment(of: [e], timeout: 1) }
      func testBare() { app.buttons["Bare"].waitForExistence(timeout: 5); app.buttons["Gone"].waitForNonExistence(timeout: 5) }
      func testFalse() { XCTAssertFalse(isBannerShown()) }
      func testDiscard() { _ = isBannerShown() }
      func testImplicit() { XCTAssertFalse(implicitBanner()) }
      private func isBannerShown() -> Bool { return app.staticTexts["Banner"].waitForExistence(timeout: 2) }
      private func implicitBanner() -> Bool { app.staticTexts["Banner"].waitForExistence(timeout: 2) }
    }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.unparsed, []);

  for (const fact of suite.tests.slice(0, 3)) {
    assert.deepEqual(fact.expectations, ["expectations are fulfilled"]);
    assert.doesNotMatch(JSON.stringify(fact.readability), /asserts nothing/);
    assert.ok(fact.assertions.length);
  }

  const bare = suite.tests[3]!;
  assert.deepEqual(bare.expectations, []);
  assert.deepEqual(bare.assertions, []);
  assert.deepEqual(bare.steps, [
    'wait for the "Bare" button',
    'wait for the "Gone" button',
  ]);
  assert.match(JSON.stringify(bare.readability), /asserts nothing/);
  assert.deepEqual(suite.tests[4]?.expectations, [
    "`isBannerShown()` is false",
  ]);
  assert.deepEqual(suite.tests[5]?.expectations, []);
  assert.deepEqual(suite.tests[6]?.expectations, [
    "`implicitBanner()` is false",
  ]);
});

test("Swift continued declarations and guard conditions keep the following proof", (t) => {
  const cwd = repository(t, {
    [PATH]: `final class ReadingUITests:
    XCTestCase {
      func testReadsText()
      throws {
        let app = XCUIApplication()
        guard let row = app.cells.firstMatch, row.exists
        else { throw XCTSkip("x") }
        row.tap()
        let shown = app.staticTexts["A"].exists
          || app.staticTexts["B"].exists
        XCTAssertTrue(shown)
        XCTAssertTrue(app.staticTexts["Detail"].exists)
      }
      func isReady()
      -> Bool { return true }
    }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.unparsed, []);
  assert.equal(suite.tests.length, 1);
  assert.deepEqual(suite.tests[0]?.expectations, [
    'the "A" or "B" text is shown',
    'the "Detail" text is shown',
  ]);
  assert.equal(suite.tests[0]?.skipped, undefined);
});

test("Swift same-file extension and struct helpers supply their assertions", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      func testExtension() { checkHome() }
      func testPrivate() { checkPrivate() }
      func testRobot() { let r = Robot(app: app); r.verify() }
    }
    extension ReadingUITests { func checkHome() { XCTAssertTrue(app.staticTexts["Home"].exists) } }
    private extension ReadingUITests { func checkPrivate() { XCTAssertTrue(app.staticTexts["Private"].exists) } }
    struct Robot {
      let app: XCUIApplication
      func verify() { XCTAssertTrue(app.staticTexts["Robot"].exists) }
    }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.unparsed, []);
  assert.deepEqual(
    suite.tests.map(({ expectations }) => expectations),
    [
      ['the "Home" text is shown'],
      ['the "Private" text is shown'],
      ['the "Robot" text is shown'],
    ],
  );
});

test("Swift calls with no readable assertion keep unknown outcomes distinct from no assertions", (t) => {
  for (const body of [
    "screen.assertShown()",
    "computed.assertShown()",
    "app.assertSignedIn()",
    'app.staticTexts["y"].assertExists()',
    "assertBanner(app)",
    "externalProof(app)",
    'expect(app.staticTexts["y"].exists).to(beTrue())',
  ]) {
    const cwd = repository(t, {
      [PATH]: simple(
        body,
        "lazy var screen = HomeScreen(app: app)\nvar computed: HomeScreen { HomeScreen(app: app) }",
      ),
      "AppUITests/Assertions.swift":
        "extension XCTestCase { func assertBanner(_ app: XCUIApplication) { XCTAssertTrue(app.exists) } }",
      "Sources/Proof.swift":
        "func externalProof(_ app: XCUIApplication) { XCTAssertTrue(app.exists) }",
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.match(
      JSON.stringify(fact.readability),
      /no outcome could be read/,
      body,
    );
    assert.doesNotMatch(
      JSON.stringify(fact.orientation),
      /does not assert/,
      body,
    );
  }

  for (const body of ['print("x")', "sleep(1)"]) {
    const cwd = repository(t, { [PATH]: simple(body) });
    assert.match(
      JSON.stringify(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.readability),
      /asserts nothing/,
    );
  }
});

test("Swift class properties, support classes and unchecked protocols create no unread tests", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase, @unchecked Sendable {
      override class var runsForEachTargetApplicationUIConfiguration: Bool { true }
      override class var otherConfiguration: Bool { false }
      func testReadsText() { XCTAssertTrue(true) }
    }
    final class Robot: NSObject { func verify() {} }
    final class HomeScreen: BaseScreen { func show() {} }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.unparsed, []);
  assert.equal(suite.tests.length, 1);
});

test("Swift extension tests keep their accepted identity when moved out of the class body", (t) => {
  const cwd = repository(t, {
    [PATH]: simple('app.buttons["Read"].tap(); XCTAssertTrue(true)'),
  });

  const before = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  acceptSwift(cwd, [before]);

  const artifact = capture(cwd, {
    [PATH]:
      'class ReadingUITests: XCTestCase {}\nextension ReadingUITests { func testReadsText() throws { let app = XCUIApplication(); app.buttons["Read"].tap(); XCTAssertTrue(true) } }',
  });

  assert.deepEqual(artifact.head.unparsed, []);
  assert.equal(artifact.head.tests[0]?.id, before.id);
  assert.equal(
    createBehaviourReport(artifact, reviewDeterministically(artifact))
      .hardFailure,
    false,
  );
  assert.ok(artifact.testChanges.every(({ status }) => status !== "deleted"));
});

test("Swift unknown extension tests stay unread and nested test classes are captured", (t) => {
  const cwd = repository(t, {
    [PATH]: `extension ImportedUITests { func testInExtension() { XCTAssertTrue(true) } }
      enum Group { class NestedUITests: XCTestCase { func testInEnum() { XCTAssertTrue(true) } } }
      struct OtherGroup { class NestedUITests: XCTestCase { func testInStruct() { XCTAssertTrue(false) } }; struct Robot: RobotProtocol { func testNotAnXCTest() {} } }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 2);
  assert.notEqual(suite.tests[0]?.id, suite.tests[1]?.id);
  assert.equal(suite.unparsed?.length, 1);
  assert.match(suite.unparsed[0]!.reason, /extension.*ImportedUITests/);
});

test("Swift non-Void tests do not run and while bodies only provide possible proof", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      func testNotRun() -> Bool { XCTAssertTrue(false); return true }
      func testVoid() -> Void { XCTAssertTrue(true) }
      func testLoop() { while ready { app.buttons["Read"].tap(); XCTAssertTrue(app.staticTexts["Body"].exists) }; XCTAssertTrue(app.staticTexts["Tail"].exists) }
    }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.unparsed, []);
  assert.equal(suite.tests.length, 2);
  assert.deepEqual(suite.tests[1]?.steps, ['may tap the "Read" button']);
  assert.deepEqual(suite.tests[1]?.expectations, [
    'the "Body" text may be shown',
    'the "Tail" text is shown',
  ]);
});

test("Swift saved existence reads expire after actions and multiline strings strip source indentation", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`let shown = app.staticTexts["Before"].exists
      let either = app.staticTexts["Before"].exists || app.staticTexts["Other"].exists
      app.buttons["Read"].tap()
      XCTAssertTrue(shown)
      XCTAssertTrue(either)
      XCTAssertEqual(app.staticTexts["Status"].label, """
          hello
            world
          """)`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, [
    "`shown` is true",
    "`either` is true",
    'the "Status" text label equals `"hello\\n\\u0020\\u0020world"`',
  ]);
});

test("Swift bounds hash runs and long acronym method names before they can stall capture", (t) => {
  for (const source of [
    "#".repeat(1_000_000),
    `class ReadingUITests: XCTestCase { func test${"A".repeat(600_000)}() { XCTAssertTrue(true) } }`,
  ]) {
    const cwd = repository(t, { [PATH]: source });

    const run = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        'import { captureSuite } from "./src/capture.ts"; process.stdout.write(JSON.stringify(captureSuite({cwd: process.argv[1], ref: "HEAD"})))',
        cwd,
      ],
      {
        cwd: process.cwd(),
        encoding: "utf8",
        maxBuffer: 4_000_000,
      },
    );

    assert.equal(run.error, undefined);
    assert.equal(run.status, 0, run.stderr);
    const suite = JSON.parse(run.stdout);
    assert.ok(suite.tests.length || suite.unparsed.length);
  }
});

test("XCUITest captures native setup, semantic controls, helpers, doc titles and skips", (t) => {
  const cwd = repository(t, { [PATH]: FIXTURE });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(suite.unparsed, []);
  assert.equal(suite.tests.length, 3);
  const [settings, read, skip] = suite.tests;
  assert.ok(settings && read && skip);
  assert.equal(settings.title, "settings expose shelf controls");
  assert.deepEqual(settings.suite, ["Reading"]);

  const hash = createHash("sha256")
    .update(`${PATH}\0ReadingUITests\0testSettingsExposeShelfControls`)
    .digest("hex")
    .slice(0, 12);

  assert.equal(settings.id, `${PATH}::${hash}`);
  assert.deepEqual(settings.setup, [
    'launch arguments "--ui-test"',
    "launch environment MODE=reading",
  ]);
  assert.deepEqual(settings.steps, ['click the "Add sample book" button']);
  assert.ok(settings.semanticLocators.includes('button "Add sample book"'));
  assert.deepEqual(settings.assertions, ["XCTAssertTrue", "XCTAssertEqual"]);
  assert.deepEqual(settings.expectations, [
    'the "Reading List" text appears',
    'the "Saved Books" text is shown',
    "the number of text views equals 0",
    'the "Added" text is shown',
  ]);
  assert.equal(read.title, "Reads the chosen text aloud");
  assert.deepEqual(read.steps, [
    'tap the "Editor" text view',
    'type "hello" into the "Editor" text view',
  ]);
  assert.deepEqual(read.expectations, [
    'the "hello" text is shown',
    'the "Book title" or "Title" text is shown',
  ]);
  assert.deepEqual(read.stepHelpers, {
    'tap the "Editor" text view': "enter",
    'type "hello" into the "Editor" text view': "enter",
  });
  assert.match(skip.skipped ?? "", /XCTSkip/);
  assert.equal(settings.needsResults, undefined);
  assert.match(settings.source ?? "", /^@MainActor\n\s*func testSettings/);
  parseCaptureArtifact(
    capture(cwd, { "src/version.swift": "let version = 1" }),
  );
});

test("XCUITest discovery is opt-in and Swift support files stay support", (t) => {
  const files = {
    [PATH]: FIXTURE,
    "Nested/OtherUITest.swift": FIXTURE,
    "AppUITests/Extra.swift": simple("XCTAssertTrue(true)"),
    "Sources/Reading.swift": FIXTURE,
    "AppUITests/Environment.swift": "let version = 1",
  };

  const off = repository(t, files, null);
  assert.deepEqual(captureSuite({ cwd: off, ref: "HEAD" }).tests, []);
  const cwd = repository(t, files);
  assert.equal(captureSuite({ cwd, ref: "HEAD" }).tests.length, 7);

  const changed = capture(cwd, {
    "AppUITests/Environment.swift": "let version = 2",
  });

  assert.deepEqual(
    changed.testChanges.map(({ testId }) => testId),
    ["file:AppUITests/Environment.swift"],
  );
  assert.doesNotMatch(JSON.stringify(changed.codeChanges ?? []), /Environment/);
});

test("added, narrowed and deleted Swift behaviours use the existing record contract", (t) => {
  const cwd = repository(t, { "src/app.swift": "let version = 1" });
  const added = capture(cwd, { [PATH]: FIXTURE });

  const record = renderReport(
    createBehaviourReport(added, reviewDeterministically(added)),
  );

  assert.match(record, /Given.*the app is set up/);
  assert.match(record, /````swift/);

  // Regenerate with BEHAVIORPROOF_UPDATE_RECORDS=1 pnpm exec vitest run test/capture-xcuitest.test.ts.
  if (process.env.BEHAVIORPROOF_UPDATE_RECORDS === "1")
    writeFileSync(
      new URL("./fixtures/xcuitest/record.md", import.meta.url),
      record,
    );

  assert.equal(
    record,
    readFileSync(
      new URL("./fixtures/xcuitest/record.md", import.meta.url),
      "utf8",
    ),
  );
  assert.match(renderInventory(added.head), /```swift/);
  git(cwd, "branch", "-f", "main", "HEAD");

  const changed = capture(cwd, {
    [PATH]: FIXTURE.replace(
      '        XCTAssertTrue(app.staticTexts["Saved Books"].exists)\n',
      "",
    ),
  });

  assert.equal(
    createBehaviourReport(changed, reviewDeterministically(changed))
      .changeRecords[0]?.contract?.verdict,
    "narrowed",
  );
  git(cwd, "branch", "-f", "main", "HEAD");
  git(cwd, "rm", PATH);
  git(cwd, "commit", "-m", "delete");

  const deleted = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.equal(
    deleted.testChanges.filter(({ testId }) => testId !== `file:${PATH}`)
      .length,
    3,
  );
  assert.match(
    renderReport(
      createBehaviourReport(deleted, reviewDeterministically(deleted)),
    ),
    /Behaviours no longer pinned/,
  );
});

test("Swift scanner ignores strings, raw and multiline strings, and nested comments", (t) => {
  const source = simple(`let text = #"raw " quote { XCTAssertTrue(false) }"#
        let multi = """
        func testFake() { /* not a comment */ }
        """
        /* outer /* nested */ func testFalse() {} */
        app.textViews["Editor"].typeText(text)
        XCTAssertEqual(app.textViews.count, 0)`);

  for (const text of [
    source,
    source.replaceAll("\n", "\r"),
    source.replaceAll("\n", "\r\n"),
  ]) {
    const cwd = repository(t, { [PATH]: text });
    const suite = captureSuite({ cwd, ref: "HEAD" });
    assert.equal(suite.tests.length, 1);
    assert.deepEqual(suite.unparsed, []);
    assert.deepEqual(suite.tests[0]?.expectations, [
      "the number of text views equals 0",
    ]);
  }
});

test("unreadable Swift never silently loses tests", (t) => {
  for (const source of [
    "class ReadingUITests: XCTestCase { func testReads() {} }\nclass ReadingUITests: XCTestCase { func testOther() {} }",
    "class ReadingUITests: XCTestCase { func testReads() {}\nfunc testIncomplete() }",
    simple('XCTAssertTrue("unterminated)'),
    simple("/* unfinished"),
    simple("XCTAssertTrue(app.ready]"),
    "class ReadingUITests: ImportedBase { func testReads() {} }",
  ]) {
    const cwd = repository(t, { [PATH]: source });
    const suite = captureSuite({ cwd, ref: "HEAD" });
    assert.equal(suite.tests.length, 0);
    assert.ok(suite.unparsed?.length);
    assert.ok(
      suite.unparsed?.every(
        ({ line, reason }) => line > 0 && reason.length > 0,
      ),
    );
  }
});

test("Swift same-file bases supply inherited tests, helpers, lifecycle and skips", (t) => {
  const source = `import XCTest
class Base: XCTestCase {
    var app = XCUIApplication()
    override func setUpWithError() throws { app.launchArguments = ["--first"]; app.launch() }
    func check() { app.buttons["Read"].tap(); XCTAssertTrue(app.staticTexts["Ready"].exists) }
    func testBase() { check() }
}
class ReadingUITests: Base { func testChild() { check() } }
class SkippedUITests: XCTestCase {
    override func setUp() { throw XCTSkip("CI") }
    func testSkipped() { XCTAssertTrue(true) }
}
class Plain { func testIgnored() {} }
`;

  const cwd = repository(t, { [PATH]: source });
  const before = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(before.tests.length, 4);
  assert.deepEqual(before.unparsed, []);
  assert.ok(
    before.tests
      .filter(({ suite }) => suite[0] !== "Skipped")
      .every(({ expectations }) =>
        expectations.includes('the "Ready" text is shown'),
      ),
  );
  assert.match(before.tests.at(-1)?.skipped ?? "", /XCTSkip/);

  const changed = capture(cwd, {
    [PATH]: source.replace('"--first"', '"--second"'),
  });

  assert.equal(
    changed.testChanges.filter(({ testId }) => !testId?.startsWith("file:"))
      .length,
    3,
  );
});

test("Swift conditions stay possible, guards stay out of outcomes and loops keep their actions", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      `if unsupported { XCTAssertTrue(unsupported); return }
        if unavailable { throw XCTSkip("platform") }
        if enabled { app.buttons["Read"].tap(); check(app, text: "optional") }
        if true { XCTAssertTrue(app.staticTexts["Certain"].exists) }
        for text in texts { app.textViews["Editor"].typeText(text); XCTAssertTrue(app.staticTexts[text].exists) }
        guard supported else { return }
        XCTAssertTrue(app.staticTexts["Done"].exists)`,
      "func check(_ driver: XCUIApplication, text: String) { XCTAssertTrue(driver.staticTexts[text].exists) }",
    ),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.equal(fact.skipped, undefined);
  assert.deepEqual(fact.steps, [
    'may tap the "Read" button',
    'type `text` into the "Editor" text view',
  ]);
  assert.deepEqual(fact.expectations, [
    'the "optional" text may be shown',
    'the "Certain" text is shown',
    "the `text` text is shown",
    'the "Done" text may be shown',
  ]);
});

test("Swift comparison sides, assertion messages and unbound names remain honest", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`let actual = app.textViews.count
        XCTAssertEqual(actual, EXPECTED, "do not report this message")
        XCTAssertEqual(sorted(events), expected.map { $0.name }, "message")
        XCTAssertFalse(app.buttons["Hidden"].exists)
        XCTAssertNotNil(app.textViews.firstMatch.value)
        let element = try XCTUnwrap(app.buttons["Read"])
        element.doubleClick()
        XCTFail("not an outcome")`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, [
    "the number of text views equals `EXPECTED`",
    "`sorted(events)` equals `expected.map { $0.name }`",
    'the "Hidden" button is not shown',
    "the first text view value is not nil",
    'the "Read" button is not nil',
    'never reaches the failure "not an outcome"',
  ]);
  assert.deepEqual(fact.steps, ['double click the "Read" button']);
});

test("Swift doc title edits keep identity and source truncation cannot hide a body change", (t) => {
  const cwd = repository(t, { [PATH]: FIXTURE });

  const changed = capture(cwd, {
    [PATH]: FIXTURE.replace(
      "Reads the chosen text aloud.",
      "The chosen text is spoken.",
    ),
  });

  assert.equal(changed.base.tests[1]?.id, changed.head.tests[1]?.id);
  assert.equal(
    changed.base.tests[1]?.sourceHash,
    changed.head.tests[1]?.sourceHash,
  );
  assert.equal(changed.testChanges[0]?.status, "modified");

  const long = simple(
    "app.launch()\n" +
      "        let unused = 1\n".repeat(100) +
      "        XCTAssertTrue(true)",
  );

  const other = repository(t, { [PATH]: long });

  const delta = capture(other, {
    [PATH]: long.replace("XCTAssertTrue(true)", "XCTAssertTrue(false)"),
  });

  assert.match(delta.base.tests[0]?.source ?? "", /\n\/\/ … \d+ more lines$/);
  assert.equal(
    compareTestContract(delta.base.tests[0]!, delta.head.tests[0]!)
      .helperChanged,
    undefined,
  );
});

// Each call to a helper is charged against the per-file read bound at its
// full cost, cached or not, so the bound fixes how many tests of this file are
// read. The cache makes that number 10 here. Without it, nested readings are
// charged again and only 2 fit; with the bound lifted, all 1,000 are read.
// Counting tests measures the work without a clock.
test("Swift helper caches preserve bound arguments and let the per-file read bound read at least 5 tests", (t) => {
  const source = `class ReadingUITests: XCTestCase {
${Array.from({ length: 1000 }, (_, i) => `func testReads${i}() { first(app) }`).join("\n")}
func first(_ driver: XCUIApplication) { ${"second(driver); ".repeat(10)} }
func second(_ driver: XCUIApplication) { ${"third(driver); ".repeat(10)} }
func third(_ driver: XCUIApplication) { ${"fourth(driver); ".repeat(10)} }
func fourth(_ driver: XCUIApplication) { driver.buttons["Read"].tap(); XCTAssertTrue(driver.staticTexts["Ready"].exists) }
}`;

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  const measured = `${suite.tests.length} tests read before the per-file read bound; bound 5 to 999`;

  process.stdout.write(`${measured}\n`);
  assert.ok(suite.tests.length >= 5 && suite.tests.length < 1000, measured);
  assert.match(suite.unparsed?.[0]?.reason ?? "", /per-file read bound/);
  assert.deepEqual(suite.tests.at(-1)?.stepCounts, [1000]);

  const overflow = simple(
    "first(app)",
    `func first(_ driver: XCUIApplication) { ${"second(driver); ".repeat(150)} }
func second(_ driver: XCUIApplication) { ${'driver.buttons["Read"].tap(); '.repeat(150)} }`,
  );

  const other = repository(t, { [PATH]: overflow });
  const before = captureSuite({ cwd: other, ref: "HEAD" });
  assert.equal(before.tests.length, 0);
  assert.match(
    before.unparsed?.[0]?.reason ?? "",
    /helper expansion exceeds the read bound/,
  );

  const changed = capture(other, {
    [PATH]:
      overflow +
      "\nclass Other: XCTestCase { func testOther() { XCTAssertTrue(true) } }",
  });

  assert.deepEqual(
    changed.head.unparsed?.map(({ changed, inSuite, ...entry }) => ({
      ...entry,
      changed: Boolean(changed),
      inSuite: Boolean(inSuite),
    })),
    before.unparsed?.map((entry) => ({
      ...entry,
      changed: true,
      inSuite: true,
    })),
  );
});

test("Swift literal conditions resolve helper values and unknown negatives stay possible", (t) => {
  const source = simple(
    `check(app, engine: "apple", enabled: false)
        check(app, engine: "express", enabled: true)`,
    `func check(_ driver: XCUIApplication, engine: String, enabled: Bool = false) {
        if enabled && engine == "express" { XCTAssertTrue(driver.staticTexts["Express"].exists) }
        else if !enabled { XCTAssertFalse(driver.staticTexts["Express"].exists) }
        if unknown { XCTAssertFalse(driver.staticTexts["Missing"].exists) }
    }`,
  );

  const cwd = repository(t, { [PATH]: source });
  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'the "Express" text is not shown',
    'may check that the "Missing" text is not shown',
    'the "Express" text is shown',
  ]);
});

test("Swift expected failures run without counted outcomes while skips do not run", (t) => {
  const source = `class ReadingUITests: XCTestCase {
    func testExpected() { XCTExpectFailure("bug"); XCTAssertTrue(false) }
    func testDecidedSkip() { if true { throw XCTSkip("CI") }; XCTAssertTrue(false) }
    func testConditional() { if unavailable { throw XCTSkip("CI") }; app.buttons["Read"].tap() }
    func testClosure() { XCTExpectFailure("bug") { XCTAssertTrue(false) } }
    func helper() { app.buttons["Read"].tap() }
}`;

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  const tests = suite.tests;
  assert.equal(tests.length, 4);
  assert.equal(tests[0]?.skipped, undefined);
  assert.deepEqual(tests[0]?.expectations, []);
  assert.deepEqual(tests[0]?.assertions, []);
  assert.ok(tests[1]?.skipped);
  assert.equal(tests[2]?.skipped, undefined);
  assert.equal(tests[3]?.skipped, undefined);
  assert.deepEqual(tests[3]?.expectations, []);
  assert.ok(
    suite.unparsed?.some(({ reason }) =>
      /expected to fail, so its outcomes are not counted/.test(reason),
    ),
  );
});

test("Swift strings keep raw escapes and literal whitespace, and all native actions name controls", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`app.buttons["Read"].doubleClick()
        app.textViews["Editor"].typeText(#"raw \\n"#)
        app.textViews["Editor"].typeText("two  spaces ")
        app.buttons["Hold"].press(forDuration: 2)
        app.tables["Items"].swipeUp()
        app.textViews["Editor"].typeKey("a", modifierFlags: .command)
        app.typeKey("b", modifierFlags: .shift)
        XCTAssertEqual(app.textViews.count, 0)`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.steps, [
    'double click the "Read" button',
    'type "raw \\\\n" into the "Editor" text view',
    'type `"two\\u0020\\u0020spaces\\u0020"` into the "Editor" text view',
    'press the "Hold" button for 2 seconds',
    'swipe up on the "Items" table',
    'type key "a" with `.command` into the "Editor" text view',
    'type key "b" with `.shift` into the app',
  ]);
});

test("Swift head config opts both refs in and ignored tests remain counted", (t) => {
  const cwd = repository(t, { [PATH]: FIXTURE }, null);

  const enabled = capture(cwd, {
    ".behaviorproof/config.json": JSON.stringify(CONFIG),
  });

  assert.equal(enabled.base.tests.length, 3);
  assert.equal(enabled.head.tests.length, 3);
  assert.deepEqual(enabled.testChanges, []);
  git(cwd, "branch", "-f", "main", "HEAD");

  const ignored = capture(cwd, {
    ".behaviorproof/config.json": JSON.stringify({
      ...CONFIG,
      ignore: ["AppUITests/"],
    }),
  });

  assert.equal(ignored.head.tests.length, 0);
  assert.equal(ignored.base.newlyIgnored?.[0]?.tests, 3);
});

test("Swift caps and unknown assertion expressions stay visible", (t) => {
  const cwd = repository(t, {
    [PATH]: FIXTURE,
    "AppUITests/EmptyUITests.swift": "import XCTest",
  });

  const changed = capture(cwd, {
    "AppUITests/EmptyUITests.swift": "import XCTest\n// no tests",
  });

  assert.ok(
    changed.head.unparsed?.some(({ path }) =>
      path.endsWith("EmptyUITests.swift"),
    ),
  );

  const limited = captureSuite(
    { cwd, ref: "HEAD" },
    { ...CAPTURE_LIMITS, items: 1 },
  );

  assert.ok(
    limited.unparsed?.some(({ reason }) =>
      /per-test item read bound/.test(reason),
    ),
  );
  assert.throws(() => parseConfig({ xcuitest: "true" }));
});

test("Swift query aliases and self app controls keep semantic locators", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`let button = self.app.buttons["Read"]
        button.tap()
        XCTAssertTrue(self.app.staticTexts["Ready"].exists)
        XCTAssertTrue(app.buttons["Read"].exists)`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.steps, ['tap the "Read" button']);
  assert.deepEqual(fact.expectations, [
    'the "Ready" text is shown',
    'the "Read" button is shown',
  ]);
  assert.deepEqual(fact.semanticLocators, ['button "Read"', 'text "Ready"']);
});

test("Swift brace layout and multiline attributes preserve tests and their source", (t) => {
  const source = `import XCTest
class ReadingUITests: XCTestCase
{
    /// Reads HTTP2 output.
    @available(macOS 14.0, *)
    @MainActor @available(macOS 14.0, *) func testReadsHTTP2Output() async throws
    {
        let app = XCUIApplication()
        app.launch()
        XCTAssertTrue(app.staticTexts["Ready"].exists)
    }
}`;

  const cwd = repository(t, { [PATH]: source });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 1);
  assert.deepEqual(suite.unparsed, []);
  assert.equal(suite.tests[0]?.title, "Reads HTTP2 output");
  assert.match(
    suite.tests[0]?.source ?? "",
    /@available.*\n@MainActor @available.*func/,
  );
});

test("Swift platform guards and nested conditional helpers never become certain outcomes", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      `if platform.machine() != "arm64" { XCTAssertTrue(platform.machine() != "arm64"); return }
        if enabled { check() }
        XCTAssertTrue(app.staticTexts["Done"].exists)`,
      `func check() { if optional { app.buttons["Read"].tap(); XCTAssertTrue(app.staticTexts["Optional"].exists) } }`,
    ),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.steps, ['may tap the "Read" button']);
  assert.deepEqual(fact.expectations, [
    'the "Optional" text may be shown',
    'the "Done" text is shown',
  ]);
});

test("Swift decides only unchanged parameters supplied as literals and keeps lexical scopes", (t) => {
  const source = simple(
    `let local = false
        if local { XCTAssertTrue(app.staticTexts["Local"].exists) }
        var count = 0; count += 1
        XCTAssertEqual(count, 1)
        if count == 0 { XCTAssertTrue(app.staticTexts["Count"].exists) }
        check(false)
        stable(false)
        outer(false)
        defaults()`,
    `func check(_ flag: Bool) {
          var flag = flag
          flag.toggle()
          if flag { XCTAssertTrue(app.staticTexts["Changed"].exists) }
        }
        func stable(_ flag: Bool) {
          if flag { XCTAssertTrue(app.staticTexts["Dead"].exists) }
          else { XCTAssertTrue(app.staticTexts["Stable"].exists) }
        }
        func outer(_ flag: Bool) { inner() }
        func inner() { if flag { XCTAssertTrue(app.staticTexts["Lexical"].exists) } }
        func defaults(_ flag: Bool = false) { if flag { XCTAssertTrue(app.staticTexts["Default"].exists) } }`,
  );

  const cwd = repository(t, { [PATH]: source });
  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, [
    'the "Local" text may be shown',
    "`count` equals 1",
    'the "Count" text may be shown',
    'the "Changed" text may be shown',
    'the "Stable" text is shown',
    'the "Lexical" text may be shown',
    'the "Default" text may be shown',
  ]);
});

test("Swift exits remove dead proof and uncertain guards keep truthful outcomes and skips", (t) => {
  const cases = [
    ['return; XCTAssertTrue(app.staticTexts["Dead"].exists)', [], false],
    [
      'if true { return }; XCTAssertTrue(app.staticTexts["Dead"].exists)',
      [],
      false,
    ],
    [
      'guard false else { return }; XCTAssertTrue(app.staticTexts["Dead"].exists)',
      [],
      false,
    ],
    [
      'guard true else { return }; XCTAssertTrue(app.staticTexts["Done"].exists)',
      ['the "Done" text is shown'],
      false,
    ],
    [
      'if true { throw XCTSkip("skip") }; XCTAssertTrue(app.staticTexts["Dead"].exists)',
      [],
      true,
    ],
    [
      'if unknown { XCTAssertTrue(unknown); return }; XCTAssertTrue(app.staticTexts["Done"].exists)',
      ['the "Done" text is shown'],
      false,
    ],
    [
      'if unknown { XCTAssert(unknown); return }; XCTAssertTrue(app.staticTexts["Done"].exists)',
      ['the "Done" text is shown'],
      false,
    ],
    [
      'if unknown { XCTAssertTrue(app.staticTexts["Guard"].exists); return }; throw XCTSkip("tail")',
      ['the "Guard" text may be shown'],
      false,
    ],
    [
      'if unknown { app.buttons["Read"].tap(); return }; XCTAssertTrue(app.staticTexts["Tail"].exists)',
      ['the "Tail" text may be shown'],
      false,
    ],
    [
      'if unknown { return check() }; XCTAssertTrue(app.staticTexts["Tail"].exists)',
      ['the "Helper" text may be shown', 'the "Tail" text may be shown'],
      false,
    ],
  ] as const;

  for (const [body, expected, skipped] of cases) {
    const cwd = repository(t, {
      [PATH]: simple(
        body,
        'func check() { XCTAssertTrue(app.staticTexts["Helper"].exists) }',
      ),
    });

    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    assert.deepEqual(fact.expectations, [...expected], body);
    assert.equal(Boolean(fact.skipped), skipped, body);
  }
});

test("Swift compile conditions and switch arms are possible and closures supply no proof", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      `#if DEBUG
        XCTAssertTrue(app.staticTexts["Debug"].exists)
        #else
        XCTAssertTrue(app.staticTexts["Release"].exists)
        #endif
        switch mode {
        case .fast: XCTAssertTrue(app.staticTexts["Fast"].exists)
        default: XCTAssertTrue(app.staticTexts["Slow"].exists)
        }
        let closure = { XCTAssertTrue(app.staticTexts["Closure"].exists) }
        for item in [] { XCTAssertTrue(app.staticTexts["Empty"].exists) }
        let check: () -> Void = { app.buttons["Read"].tap() }
        check()`,
      'func check() { XCTAssertTrue(app.staticTexts["Shadowed"].exists) }',
    ),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'the "Debug" text may be shown',
    'the "Release" text may be shown',
    'the "Fast" text may be shown',
    'the "Slow" text may be shown',
  ]);
});

test("Swift discovery follows XCTest signatures and reports unresolved inherited proof", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
    private func testPrivate() { XCTAssertTrue(false) }
    static func testStatic() { XCTAssertTrue(false) }
    class func testClass() { XCTAssertTrue(false) }
    func testArgument(value: String) { XCTAssertTrue(false) }
    func testReal() { func testNested() { XCTAssertTrue(false) }; XCTAssertTrue(true) }
  }
  class ImportedUITests: ImportedBase { func testImported() {} }
  class IndirectUITests: OtherFileBase { func testIndirect() {} }
  class MixedUITests: XCTestCase, ImportedMixin { func testMixed() { XCTAssertTrue(true) } }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 2);
  assert.equal(suite.tests[0]?.expectations.length, 1);
  assert.ok(
    suite.unparsed?.some(({ reason }) => reason.includes("ImportedBase")),
  );
  assert.ok(
    suite.unparsed?.some(({ reason }) => reason.includes("OtherFileBase")),
  );
  assert.ok(
    suite.unparsed?.some(({ reason }) => reason.includes("ImportedMixin")),
  );
  assert.ok(suite.unparsed?.every(({ reason }) => !/parameters/.test(reason)));
});

test("Swift helper depth keeps deep edits hashed and names the lost proof", (t) => {
  const source = simple(
    "one()",
    `func one() { two() }
    func two() { three() }
    func three() { four() }
    func four() { five() }
    func five() { six() }
    func six() { XCTAssertTrue(app.staticTexts["Deep"].exists) }`,
  );

  const cwd = repository(t, { [PATH]: source });
  const before = captureSuite({ cwd, ref: "HEAD" });
  assert.ok(
    before.unparsed?.some(({ reason }) => /helper.*depth/.test(reason)),
  );

  const changed = capture(cwd, {
    [PATH]: source.replace('XCTAssertTrue(app.staticTexts["Deep"].exists)', ""),
  });

  assert.notEqual(
    changed.base.tests[0]?.sourceHash,
    changed.head.tests[0]?.sourceHash,
  );
  assert.equal(changed.testChanges[0]?.status, "modified");
});

test("Swift launch setup keeps values and drops helper calls and routine launches", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`app.launchEnvironment = ShelfLaunchValues.standard()
    app.launchEnvironment["MODE"] = "reading"
    app.launchArguments = ["--ui-test"]
    app.launch()
    XCTAssertTrue(app.staticTexts["Done"].exists)`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.setup, [
    "launch environment MODE=reading",
    'launch arguments "--ui-test"',
  ]);
});

test("Swift hostile files stay unread while other files capture and inherited tests respect the item cap", (t) => {
  const hostile = [
    simple(
      "XCTAssertTrue(" + "(".repeat(20000) + "true" + ")".repeat(20000) + ")",
    ),
    simple(
      "XCTAssertTrue(" + "f(".repeat(1500) + "true" + ")".repeat(1500) + ")",
    ),
    simple('"unterminated'),
    simple("/* unterminated"),
    Array.from(
      { length: 2000 },
      (_, i) =>
        `class Base${i}: ${i ? `Base${i - 1}` : "XCTestCase"} { func test${i}() {} }`,
    ).join("\n"),
    // Only the deepest class has a test, so the item cap cannot stop the
    // walk early and an uncached lineage would visit every class again.
    Array.from(
      { length: 2000 },
      (_, i) =>
        `class Base${i}: ${i ? `Base${i - 1}` : "XCTestCase"} {${i === 1999 ? " func testDeepest() {}" : ""} }`,
    ).join("\n"),
  ];

  for (const source of hostile) {
    const cwd = repository(t, {
      [PATH]: source,
      "OtherUITests.swift": simple("XCTAssertTrue(true)"),
    });

    const scanSwift = scanner.scanSwift;
    const startsWith = String.prototype.startsWith;
    const tokenReadLimit = 8 * source.length;
    let sourceChecks = 0;
    let tokenReads = 0;

    const scan = vi
      .spyOn(scanner, "scanSwift")
      .mockImplementation((text, options) => {
        if (text !== source) return scanSwift(text, options);

        const checks = vi
          .spyOn(String.prototype, "startsWith")
          .mockImplementation(function (this: string, prefix, position) {
            if (this === source) sourceChecks += 1;

            return startsWith.call(this, prefix, position);
          });

        try {
          return scanSwift(text, options).map((token) => ({
            ...token,
            get text() {
              tokenReads += 1;

              if (tokenReads > tokenReadLimit)
                throw new Error("Swift token read budget exhausted");

              return token.text;
            },
          }));
        } finally {
          checks.mockRestore();
        }
      });

    const lineage = vi.spyOn(SwiftBlocks.prototype, "lineage");
    const before = process.cpuUsage();

    try {
      const suite = captureSuite({ cwd, ref: "HEAD" });
      const used = process.cpuUsage(before);
      assert.equal(suite.tests.length, 1);
      assert.ok(suite.unparsed?.some(({ path }) => path === PATH));
      assert.ok(
        sourceChecks > 0 && sourceChecks <= 4 * source.length,
        `Swift source checks: ${sourceChecks} for ${source.length} characters`,
      );
      assert.ok(
        tokenReads <= tokenReadLimit,
        `Swift token reads: ${tokenReads}, limit: ${tokenReadLimit}`,
      );
      assert.ok(
        lineage.mock.calls.length <= 512,
        `Swift class visits: ${lineage.mock.calls.length}, limit: 512`,
      );
      // Main's 2.5 s bound, measured as this process's CPU time so a busy
      // machine cannot fail it. It catches slow work outside the counted
      // scanner seams, which runs on this process's thread.
      assert.ok(
        (used.user + used.system) / 1000 < 2500,
        `Swift capture CPU time: ${(used.user + used.system) / 1000} ms, limit: 2500 ms`,
      );
    } finally {
      lineage.mockRestore();
      scan.mockRestore();
    }
  }

  const chain = Array.from(
    { length: 20 },
    (_, i) =>
      `class Base${i}: ${i ? `Base${i - 1}` : "XCTestCase"} { func test${i}() {} }`,
  ).join("\n");

  const cwd = repository(t, { [PATH]: chain });

  const suite = captureSuite(
    { cwd, ref: "HEAD" },
    { ...CAPTURE_LIMITS, items: 25 },
  );

  assert.equal(suite.tests.length, 0);
  assert.equal(suite.unparsed?.length, 1);
  assert.match(suite.unparsed?.[0]?.reason ?? "", /item|bound|cap/);
});

test("Swift statements keep 800 characters in added changed and deleted records", (t) => {
  const checks = Array.from(
    { length: 12 },
    (_, i) =>
      `XCTAssertTrue(app.staticTexts["Outcome ${i} remains visible"].exists)`,
  ).join("; ");

  const cwd = repository(t, { "src/version.swift": "let version = 1" });
  const added = capture(cwd, { [PATH]: simple(checks) });

  const render = (delta: ReturnType<typeof capture>) =>
    renderReport(createBehaviourReport(delta, reviewDeterministically(delta)))
      .split("\n")
      .filter((line) => /[Gg]iven|\*\*Was:|\*\*Now:/.test(line))
      .join("\n");

  assert.match(render(added), /Outcome 11 remains visible/);
  git(cwd, "branch", "-f", "main", "HEAD");

  const changed = capture(cwd, {
    [PATH]: simple(checks.replace("Outcome 0", "Updated 0")),
  });

  assert.match(render(changed), /Outcome 11 remains visible/);
  git(cwd, "branch", "-f", "main", "HEAD");
  git(cwd, "rm", PATH);
  git(cwd, "commit", "-m", "delete");

  const deleted = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  assert.match(render(deleted), /Outcome 11 remains visible/);
});

test("Swift switch exits cannot hide other arms and nested compile exits cannot hide siblings", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`switch mode {
    case .fast: XCTAssertTrue(app.staticTexts["Fast"].exists); return
    default: XCTAssertTrue(app.staticTexts["Slow"].exists); return
    }
    }
    func testCompileBranches() {
    #if DEBUG
    #if ARM
    return
    #else
    XCTAssertTrue(app.staticTexts["Other CPU"].exists)
    #endif
    XCTAssertTrue(app.staticTexts["Debug tail"].exists)
    #else
    XCTAssertTrue(app.staticTexts["Release"].exists)
    #endif
    XCTAssertTrue(app.staticTexts["Tail"].exists)`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.ok(fact.expectations.includes('the "Fast" text may be shown'));
  assert.ok(fact.expectations.includes('the "Slow" text may be shown'));
  assert.ok(
    captureSuite({ cwd, ref: "HEAD" }).tests[1]?.expectations.includes(
      'the "Release" text may be shown',
    ),
  );
});

// A condition longer than its read bound stays undecided without being
// walked. Walked one "!" at a time, this chain took about 4.5 s of CPU time
// and could not be read at all; within the bound it takes about 20 ms. The
// bound leaves room for a slower CI CPU, and CPU time leaves out git and
// other processes on a busy machine. Growth between two chain lengths does
// not fit here: scanning the chain is rightly linear, and both runs are too
// short for their ratio to settle.
test("Swift literals with different numeric spellings stay undecided and a 20,000-step unary chain is read in under 1 second of CPU time", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`if 1 == 1.0 { XCTAssertTrue(app.staticTexts["Numeric"].exists) }
    if ${"!".repeat(20000)}unknown { XCTAssertTrue(app.staticTexts["Unary"].exists) }`),
  });

  const { result: suite, ms } = cpuTime(() =>
    captureSuite({ cwd, ref: "HEAD" }),
  );

  const measured = `the unary chain took ${ms.toFixed(0)} ms of CPU time; bound 1,000 ms`;

  process.stdout.write(`${measured}\n`);
  assert.ok(ms < 1_000, measured);
  assert.deepEqual(suite.tests[0]?.expectations, [
    'the "Numeric" text may be shown',
    'the "Unary" text may be shown',
  ]);
});

test("Swift unresolved bases without declared test methods stay ignored", (t) => {
  const cwd = repository(t, {
    [PATH]: simple("XCTAssertTrue(true)") + "\nclass Child: ImportedBase {}",
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 1);
  assert.deepEqual(suite.unparsed, []);
});

test("Swift nested statement hashes stay within a file read budget", (t) => {
  const source = simple(
    "if unknown { ".repeat(24) +
      'XCTAssertTrue(app.staticTexts["Nested"].exists)' +
      " }".repeat(24),
  );

  const cwd = repository(t, { [PATH]: source });

  const result = execFileSync(
    process.execPath,
    [
      "--max-old-space-size=128",
      "bin/behaviorproof.mjs",
      "inventory",
      "--cwd",
      cwd,
      "--ref",
      "HEAD",
      "--out",
      path.join(cwd, "inventory.md"),
    ],
    { encoding: "utf8" },
  );

  assert.match(result, /1 E2E tests/);
});

test("Swift tails after every alternative exits contain no proof", (t) => {
  for (const body of [
    'if unknown { return } else { return }; XCTAssertTrue(app.staticTexts["Dead"].exists)',
    'switch mode { case .fast: return; default: return }; XCTAssertTrue(app.staticTexts["Dead"].exists)',
  ]) {
    const cwd = repository(t, { [PATH]: simple(body) });
    assert.deepEqual(
      captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations,
      [],
      body,
    );
  }
});

test("Swift helper mutation and variadic signatures never decide branches or render stale values", (t) => {
  const source = simple(
    `loop(false); nested(false); mutate(false); variadic(false, 1, 2)
    let local = false
    stable(local)
    if unknown { app.launchEnvironment["MODE"] = "possible" }`,
    `func loop(_ flag: Bool) {
      var flag = flag
      for item in items { flag = true }
      if flag { XCTAssertTrue(app.staticTexts["Loop"].exists) }
    }
    func nested(_ flag: Bool) {
      var flag = flag
      func inner() { flag = true }
      if flag { XCTAssertTrue(app.staticTexts["Nested write"].exists) }
    }
    func mutate(_ flag: Bool) {
      var flag = flag
      update(&flag)
      XCTAssertEqual(flag, true)
      if flag { XCTAssertTrue(app.staticTexts["Inout"].exists) }
    }
    func variadic(_ flag: Bool, _ rest: Int...) {
      if flag { XCTAssertTrue(app.staticTexts["Variadic"].exists) }
    }
    func stable(_ flag: Bool) {
      if flag { XCTAssertTrue(app.staticTexts["Named argument"].exists) }
    }`,
  );

  const cwd = repository(t, { [PATH]: source });
  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, [
    'the "Loop" text may be shown',
    'the "Nested write" text may be shown',
    "`flag` equals true",
    'the "Inout" text may be shown',
    'the "Variadic" text may be shown',
    'the "Named argument" text may be shown',
  ]);
  assert.deepEqual(fact.setup, ["may launch environment MODE=possible"]);
});

test("Swift class chains and source text have per-file bounds even without inherited methods", (t) => {
  for (const source of [
    Array.from(
      { length: 200 },
      (_, i) => `class Base${i}: ${i ? `Base${i - 1}` : "XCTestCase"} {}`,
    ).join("\n"),
    " ".repeat(1_048_577),
  ]) {
    const cwd = repository(t, {
      [PATH]: source,
      "OtherUITests.swift": simple("XCTAssertTrue(true)"),
    });

    const suite = captureSuite({ cwd, ref: "HEAD" });
    assert.equal(suite.tests.length, 1);
    assert.match(suite.unparsed?.[0]?.reason ?? "", /read bound/);
  }
});

test("Swift a literal false while loop supplies no outcomes", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      'while false { XCTAssertTrue(app.staticTexts["Dead"].exists) }; XCTAssertTrue(app.staticTexts["Done"].exists)',
    ),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'the "Done" text is shown',
  ]);
});

test("Swift local let shadowing never inherits a helper parameter decision", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      "check(false)",
      `func check(_ flag: Bool) {
    if unknown {
      let flag: Bool = feature.enabled
      if flag { XCTAssertTrue(app.staticTexts["Local shadow"].exists) }
    }
  }`,
    ),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'the "Local shadow" text may be shown',
  ]);
});

test("Swift distinct helper bindings share a deterministic per-file work budget", (t) => {
  const methods = Array.from(
    { length: 800 },
    (_, i) => `func test${i}() { big(${i}) }`,
  ).join("\n");

  const assertions = Array.from(
    { length: 60 },
    (_, i) => `XCTAssertTrue(app.staticTexts["Outcome ${i}"].exists)`,
  ).join("; ");

  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase { ${methods}\nfunc big(_ value: Int) { ${assertions} } }`,
    "OtherUITests.swift": simple("XCTAssertTrue(true)"),
  });

  const start = performance.now();
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.ok(suite.tests.length > 1 && suite.tests.length < 801);
  assert.equal(suite.unparsed?.length, 1);
  assert.match(suite.unparsed?.[0]?.reason ?? "", /per-file read bound/);
  assert.ok(performance.now() - start < 10000);
});

test("Swift tuple bindings shadow parameters and helper names", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      `checkFlag(false)
    let (check, other) = makeCallbacks()
    check()`,
      `func checkFlag(_ flag: Bool) {
      if unknown {
        let (flag, other) = getFlags()
        if flag { XCTAssertTrue(app.staticTexts["Local shadow"].exists) }
        XCTAssertEqual(flag, true)
      }
    }
    func check() { XCTAssertTrue(app.staticTexts["Uncalled"].exists) }`,
    ),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    'the "Local shadow" text may be shown',
    "`flag` may equal true",
  ]);
});

test("Swift throwing assertions keep body actions without claiming their positive outcomes", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      `XCTAssertThrowsError(try checkReady()) { error in
            XCTAssertEqual(error.localizedDescription, "offline")
        }
        XCTFail("unexpected path")`,
      `func checkReady() throws {
            app.buttons["Read"].tap()
            XCTAssertTrue(app.staticTexts["Ready"].waitForExistence(timeout: 1))
        }`,
    ),
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  const fact = suite.tests[0]!;
  assert.deepEqual(fact.steps, ['tap the "Read" button']);
  assert.deepEqual(fact.expectations, [
    "`try checkReady()` throws an error",
    '`error.localizedDescription` equals "offline"',
    'never reaches the failure "unexpected path"',
  ]);
  assert.doesNotMatch(JSON.stringify(fact.expectations), /\bappears\b/);
});

test("Swift waits inside assertions keep their polarity and standalone disappearance only waits", (t) => {
  const cwd = repository(t, {
    [PATH]:
      simple(`XCTAssertFalse(app.staticTexts["Never"].waitForExistence(timeout: 1))
        XCTAssertTrue(!app.staticTexts["Not"].waitForExistence(timeout: 1))
        XCTAssertEqual(app.staticTexts["Equal"].waitForExistence(timeout: 1), false)
        let ok = app.staticTexts["Saved"].waitForExistence(timeout: 1)
        XCTAssertFalse(ok)
        XCTAssertTrue(app.staticTexts["Gone"].waitForNonExistence(timeout: 1))
        app.staticTexts["Lost"].waitForNonExistence(timeout: 1)
        app.waitForIdle(5)
        app.waitForState(timeout: 1)`),
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });
  const fact = suite.tests[0]!;
  assert.deepEqual(fact.expectations, [
    '`app.staticTexts["Never"].waitForExistence(timeout: 1)` is false',
    '`!app.staticTexts["Not"].waitForExistence(timeout: 1)` is true',
    '`app.staticTexts["Equal"].waitForExistence(timeout: 1)` equals false',
    "`ok` is false",
    'the "Gone" text disappears',
  ]);
  assert.ok(!fact.steps.some((step) => step.includes("idle")));
  assert.ok(!fact.steps.some((step) => step.includes("state")));
  assert.doesNotMatch(JSON.stringify(fact.expectations), /\bappears\b/);
});

test("Swift conditional skip calls and plain return guards leave following proof possible", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
    func testIf() throws { try XCTSkipIf(unavailable); XCTAssertTrue(app.staticTexts["If"].exists) }
    func testUnless() throws { try XCTSkipUnless(available); XCTAssertTrue(app.staticTexts["Unless"].exists) }
    func testDecided() throws { try XCTSkipIf(true); XCTAssertTrue(false) }
    func testUnconditional() throws { throw XCTSkip("skip"); XCTAssertTrue(false) }
    func testReturn() { if unknown { return }; XCTAssertTrue(app.staticTexts["Return"].exists) }
    func testGuard() { guard unknown else { return }; XCTAssertTrue(app.staticTexts["Guard"].exists) }
    func testRuns() throws { try XCTSkipUnless(true); XCTAssertTrue(app.staticTexts["Runs"].exists) }
  }`,
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(
    facts.map(({ expectations }) => expectations),
    [
      ['the "If" text may be shown'],
      ['the "Unless" text may be shown'],
      [],
      [],
      ['the "Return" text may be shown'],
      ['the "Guard" text may be shown'],
      ['the "Runs" text is shown'],
    ],
  );
  assert.deepEqual(
    facts.map(({ skipped }) => Boolean(skipped)),
    [false, false, true, true, false, false, false],
  );
});

test("Swift exits within loops make later body and polling tails possible", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
    func testContinue() { for label in ["A", "B"] { if ready { continue }; app.buttons["Read"].tap(); XCTAssertTrue(app.staticTexts["Done"].exists) } }
    func testBreak() { for label in ["A", "B"] { if ready { break }; XCTAssertTrue(app.staticTexts["Done"].exists) } }
    func testPoll() { for label in ["A", "B"] { guard ready else { return }; XCTAssertTrue(app.staticTexts["Done"].exists) }; XCTAssertTrue(app.staticTexts["Tail"].exists) }
  }`,
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(
    facts.map(({ expectations }) => expectations),
    [
      ['the "Done" text may be shown'],
      ['the "Done" text may be shown'],
      ['the "Done" text may be shown', 'the "Tail" text may be shown'],
    ],
  );
  assert.deepEqual(facts[0]?.steps, ['may tap the "Read" button']);
});

test("Swift saved reads expire after other statements and mutated setup drops stale keys", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`let before = app.staticTexts["Status"].label
        app.buttons["Read"].tap()
        XCTAssertNotEqual(app.staticTexts["Status"].label, before)
        let current = app.staticTexts["Status"].label
        XCTAssertEqual(current, "ready")
        XCTAssertEqual(current, "still ready")
        let old = app.staticTexts["Status"].label
        app.staticTexts["Ready"].waitForExistence(timeout: 1)
        XCTAssertEqual(old, "idle")
        var env = ["MODE": "old"]
        env.removeValue(forKey: "MODE")
        app.launchEnvironment = env`),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, [
    'the "Status" text label does not equal `before`',
    'the "Status" text label equals "ready"',
    'the "Status" text label equals "still ready"',
    '`old` equals "idle"',
  ]);
  assert.doesNotMatch(JSON.stringify(fact.setup ?? []), /MODE.*old/);
});

test("Swift indirect assertions stay unread while a test that asserts nothing still says so", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
    func testKnown() { check(self, true) }
    func testImported() { importedCheck(self, true) }
    func testClosure() { poll { XCTAssertTrue(app.staticTexts["Ready"].exists) } }
    func testBound() { poll(self.check) }
    func testSaved() { let f = self.check; f(self, true) }
    func testEmpty() { app.buttons["Read"].tap() }
    func check(_ test: XCTestCase, _ value: Bool) { XCTAssertTrue(value) }
  }`,
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.deepEqual(facts[0]?.expectations, ["true is true"]);

  for (const fact of facts.slice(1, 5)) {
    assert.doesNotMatch(
      JSON.stringify(fact.orientation.deductions),
      /does not assert/,
    );
    assert.match(
      JSON.stringify(fact.readability.deductions),
      /no outcome could be read/,
    );
    assert.doesNotMatch(
      JSON.stringify(fact.readability.deductions),
      /asserts nothing/,
    );
  }

  assert.match(
    JSON.stringify(facts[5]?.readability.deductions),
    /asserts nothing/,
  );
});

test("Swift prototype names cannot break capture or record rendering", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`app.constructor()
        app.__proto__()
        app.toString()
        app.hasOwnProperty()
        XCTAssertTrue(app.staticTexts["Done"].exists)`),
  });

  const artifact = capture(cwd, { "Sources/version.swift": "let version = 1" });
  parseCaptureArtifact(artifact);
  assert.equal(artifact.head.tests.length, 1);
  assert.match(
    renderReport(
      createBehaviourReport(artifact, reviewDeterministically(artifact)),
    ),
    /Whole suite:\*\* 1 test/,
  );
});

test("Swift significant whitespace stays visible in record and inventory literals", (t) => {
  const cwd = repository(t, { "Sources/version.swift": "let version = 1" });

  const artifact = capture(cwd, {
    [PATH]:
      simple(String.raw`XCTAssertNotEqual(app.staticTexts["Status"].label, "  ")
        XCTAssertEqual(app.staticTexts["Status"].label, "a  b")
        XCTAssertEqual(app.staticTexts["Status"].label, "\t\n")`),
  });

  const record = renderReport(
    createBehaviourReport(artifact, reviewDeterministically(artifact)),
  );

  const inventory = renderInventory(artifact.head);

  for (const output of [record, inventory]) {
    assert.match(output, /does not equal two spaces/);
    assert.ok(output.includes('`"a\\u0020\\u0020b"`'));
    assert.ok(output.includes('`"\\t\\n"`'));
  }
});

test("Swift support changes ignore comments and imports but retain constants beside test edits", (t) => {
  const original =
    simple('XCTAssertEqual(app.staticTexts["Ready"].label, expected)') +
    '\nlet expected = "old"\n';

  const cwd = repository(t, { [PATH]: original });

  const artifact = capture(cwd, {
    [PATH]: original.replace('"old"', '"new"').replace('"Ready"', '"Done"'),
  });

  assert.equal(
    artifact.testChanges.filter(({ testId }) => testId === `file:${PATH}`)
      .length,
    1,
  );

  const shell = createBehaviourReport(
    artifact,
    reviewDeterministically(artifact),
  );

  assert.doesNotMatch(
    renderReport(shell),
    /Shared code in this test file changed/,
  );
  git(cwd, "branch", "-f", "main", "HEAD");

  const comments = capture(cwd, {
    [PATH]: readFileSync(path.join(cwd, PATH), "utf8")
      .replace(
        "import XCTest",
        "import XCTest\nimport Foundation\n// extra comment",
      )
      .replace("func testReadsText", "/// Reads text.\n    func testReadsText"),
  });

  assert.equal(
    comments.testChanges.filter(({ testId }) => testId === `file:${PATH}`)
      .length,
    0,
  );
});

test("Swift a fully read added test file has no support record", (t) => {
  const cwd = repository(t, { "Sources/version.swift": "let version = 1" });

  const artifact = capture(cwd, {
    [PATH]: simple("XCTAssertTrue(true)", 'func unused() { print("hello") }'),
  });

  assert.equal(artifact.testChanges.length, 1);
  assert.notEqual(artifact.testChanges[0]?.testId, `file:${PATH}`);
});

test("Swift unread scopes preserve real accepted deletions and keep imported tests unread", (t) => {
  const kept =
    'func testKeep() { XCTAssertTrue(app.staticTexts["Kept"].exists) }';

  const removed =
    'func testRemoved() { XCTAssertTrue(app.staticTexts["Removed"].exists) }';

  for (const neighbour of [
    "class OtherUITests: ImportedBase { func testOther() { XCTAssertTrue(true) } }",
    "class OtherUITests: XCTestCase { func testOther() { XCTExpectFailure(); XCTAssertTrue(false) } }",
  ]) {
    for (const head of [
      `class ReadingUITests: XCTestCase { ${kept} }`,
      "",
      `class ReadingUITests: ImportedBase { ${kept} }`,
    ]) {
      const source = `class ReadingUITests: XCTestCase { ${kept}; ${removed} }\n${neighbour}`;
      const cwd = repository(t, { [PATH]: source });
      const suite = captureSuite({ cwd, ref: "HEAD" });

      const accepted = suite.tests.filter(
        ({ testClass }) => testClass === "ReadingUITests",
      );

      assert.equal(accepted.length, 2);
      write(cwd, {
        ".behaviorproof/catalogue.json": JSON.stringify(
          accepted.map((fact, at) => ({
            key: `read-${at}`,
            feature: "Reading",
            given: "the app is open",
            when: fact.title,
            then: fact.expectations,
            testIds: [fact.id],
          })),
        ),
      });
      git(cwd, "add", ".");
      git(cwd, "commit", "-m", "accept");
      git(cwd, "branch", "-f", "main", "HEAD");
      const artifact = capture(cwd, { [PATH]: `${head}\n${neighbour}` });
      parseCaptureArtifact(artifact);

      const report = createBehaviourReport(
        artifact,
        reviewDeterministically(artifact),
      );

      const record = renderReport(report);

      assert.equal(report.hardFailure, true);
      assert.match(record, /no longer exist/);

      if (!head.includes("ImportedBase")) {
        // The deleted test never acts as the user, so it proved nothing at
        // base and is listed under its own section (#678); it is not hidden.
        assert.match(record, /Deleted tests that proved nothing/);
        assert.equal(
          artifact.testChanges.filter(
            ({ status, testId }) =>
              status === "deleted" && testId !== `file:${PATH}`,
          ).length,
          head ? 1 : 2,
        );
      }
    }
  }
});

test("Swift unread test item bounds do not hide a deletion in the same class", (t) => {
  const source = `class ReadingUITests: XCTestCase {
    func testDeleted() { XCTAssertTrue(app.staticTexts["Deleted"].exists) }
    func testTooBig() { XCTAssertTrue(app.staticTexts["A"].exists); XCTAssertTrue(app.staticTexts["B"].exists) }
  }`;

  const cwd = repository(t, { [PATH]: source });
  const base = captureSuite({ cwd, ref: "HEAD" });
  const deleted = base.tests[0]!;
  write(cwd, {
    ".behaviorproof/catalogue.json": JSON.stringify([
      {
        key: "deleted",
        feature: "Reading",
        given: "the app is open",
        when: "read",
        then: deleted.expectations,
        testIds: [deleted.id],
      },
    ]),
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "accept");
  git(cwd, "branch", "-f", "main", "HEAD");
  capture(cwd, {
    [PATH]: source.replace(
      'func testDeleted() { XCTAssertTrue(app.staticTexts["Deleted"].exists) }',
      "",
    ),
  });

  const artifact = captureRepository(
    {
      cwd,
      baseRef: "main",
      headRef: "HEAD",
      prBody: "",
    },
    { ...CAPTURE_LIMITS, items: 1 },
  );

  assert.match(JSON.stringify(artifact.head.unparsed), /read bound/);
  assert.ok(
    artifact.testChanges.some(
      ({ testId, status }) => testId === deleted.id && status === "deleted",
    ),
  );
  assert.equal(
    createBehaviourReport(artifact, reviewDeterministically(artifact))
      .hardFailure,
    true,
  );
});

test("Swift conditional test declarations become scoped unread evidence instead of removals", (t) => {
  const original =
    'class ReadingUITests: XCTestCase { func testRead() { app.buttons["Read"].tap(); XCTAssertTrue(true) } }';

  const cwd = repository(t, { [PATH]: original });
  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  write(cwd, {
    ".behaviorproof/catalogue.json": JSON.stringify([
      {
        key: "read",
        feature: "Reading",
        given: "the app is open",
        when: "read",
        then: fact.expectations,
        testIds: [fact.id],
      },
    ]),
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "accept");
  git(cwd, "branch", "-f", "main", "HEAD");

  const artifact = capture(cwd, {
    [PATH]: `#if os(macOS)\n${original}\n#endif`,
  });

  assert.ok(
    artifact.head.unparsed?.some(
      ({ scope }) => scope?.kind === "class" && scope.name === "ReadingUITests",
    ),
  );
  assert.equal(artifact.head.tests.length, 0);
  assert.doesNotMatch(
    JSON.stringify(artifact.head.unparsed),
    /cannot be resolved to XCTestCase/,
  );
  assert.equal(
    artifact.testChanges.some(({ status }) => status === "deleted"),
    false,
  );
  assert.equal(
    createBehaviourReport(artifact, reviewDeterministically(artifact))
      .hardFailure,
    false,
  );
});

test("Swift file work budgets retain earlier proof and scope only the remaining tests", (t) => {
  const body = Array.from(
    { length: 800 },
    (_, at) => `let x${at} = ${at}`,
  ).join("\n");

  const source = `class ReadingUITests: XCTestCase {
    func testFirst() { app.buttons["Read"].tap(); XCTAssertTrue(true) }
    ${Array.from({ length: 120 }, (_, at) => `func testWork${at}() { big(${at}) }`).join("\n")}
    func big(_ value: Int) { ${body}; XCTAssertEqual(value, 1) }
  }`;

  const cwd = repository(t, { [PATH]: source });
  const first = captureSuite({ cwd, ref: "HEAD" });
  const second = captureSuite({ cwd, ref: "HEAD" });
  assert.deepEqual(first, second);
  assert.ok(first.tests.some(({ title }) => title === "first"));

  const unread =
    first.unparsed?.filter(({ reason }) =>
      /per-file read bound/.test(reason),
    ) ?? [];

  assert.equal(unread.length, 1);
  assert.equal(unread[0]?.scope?.kind, "tests");

  if (unread[0]?.scope?.kind === "tests")
    assert.ok(unread[0].scope.testIds.length > 1);
  const lastId = `${PATH}::${createHash("sha256").update(`${PATH}\0ReadingUITests\0testWork119`).digest("hex").slice(0, 12)}`;
  assert.ok(
    unread.some(
      ({ scope }) => scope?.kind === "tests" && scope.testIds.includes(lastId),
    ),
  );
  const firstFact = first.tests[0]!;
  acceptSwift(cwd, [firstFact, { id: lastId, expectations: ["true is true"] }]);
  const changed = capture(cwd, { "Sources/app.swift": "let version = 2" });
  parseCaptureArtifact(changed);
  assert.equal(
    createBehaviourReport(changed, reviewDeterministically(changed))
      .hardFailure,
    false,
  );
  git(cwd, "branch", "-f", "main", "HEAD");

  const removed = capture(cwd, {
    [PATH]: source.replace(
      'func testFirst() { app.buttons["Read"].tap(); XCTAssertTrue(true) }',
      "",
    ),
  });

  assert.equal(
    createBehaviourReport(removed, reviewDeterministically(removed))
      .hardFailure,
    true,
  );
}, 15_000);

test("Swift saved assertion callbacks and conditional wait headers never invent outcomes", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
    func testSaved() { let f = self.check; f() }
    func testPassed() { let f = { XCTAssertTrue(true) }; poll(f) }
    func testHeader() { while app.staticTexts["Ready"].waitForExistence(timeout: 1) { if ready { break } }; XCTAssertTrue(app.staticTexts["Tail"].exists) }
    func check() { XCTAssertTrue(true) }
  }`,
  });

  const suite = captureSuite({ cwd, ref: "HEAD" });

  for (const fact of suite.tests.slice(0, 2)) {
    assert.match(
      JSON.stringify(fact.readability.deductions),
      /no outcome could be read/,
    );
    assert.doesNotMatch(
      JSON.stringify(fact.readability.deductions),
      /asserts nothing/,
    );
  }

  assert.doesNotMatch(
    JSON.stringify(suite.tests[2]?.expectations),
    /\bappears\b/,
  );
});

test("Swift imported bases gained by a neighbour do not hide accepted deletions", (t) => {
  const source = `class ReadingUITests: XCTestCase {
    func testKeep() { app.buttons["Read"].tap(); XCTAssertTrue(true) }
    func testDeleted() { app.buttons["Read"].tap(); XCTAssertTrue(false) }
  }
  class OtherUITests: XCTestCase { func testOther() { XCTAssertTrue(true) } }`;

  const cwd = repository(t, { [PATH]: source });
  const tests = captureSuite({ cwd, ref: "HEAD" }).tests;
  write(cwd, {
    ".behaviorproof/catalogue.json": JSON.stringify(
      tests.map((fact, at) => ({
        key: `test-${at}`,
        feature: "Reading",
        given: "the app is open",
        when: fact.title,
        then: fact.expectations,
        testIds: [fact.id],
      })),
    ),
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "accept");
  git(cwd, "branch", "-f", "main", "HEAD");

  const artifact = capture(cwd, {
    [PATH]: source
      .replace(
        'func testDeleted() { app.buttons["Read"].tap(); XCTAssertTrue(false) }',
        "",
      )
      .replace("OtherUITests: XCTestCase", "OtherUITests: ImportedBase"),
  });

  const report = createBehaviourReport(
    artifact,
    reviewDeterministically(artifact),
  );

  assert.equal(report.hardFailure, true);
  assert.equal(
    artifact.testChanges.filter(
      ({ status, testId }) => status === "deleted" && testId !== `file:${PATH}`,
    ).length,
    1,
  );
  assert.match(renderReport(report), /no longer exist/);
});

test("Swift closures passed in parentheses supply unread outcomes without running their bodies", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(
      'poll({ XCTAssertTrue(app.staticTexts["Uncalled"].exists) })',
    ),
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.expectations, []);
  assert.deepEqual(fact.assertions, []);
  assert.match(
    JSON.stringify(fact.readability.deductions),
    /no outcome could be read/,
  );
});

test("Swift significant whitespace inside code expressions stays visible", (t) => {
  const cwd = repository(t, { "Sources/version.swift": "let version = 1" });

  const artifact = capture(cwd, {
    [PATH]: simple(
      'XCTAssertEqual(values, ["  ", "a  b"])\nXCTAssertTrue(joined.contains("  "))',
    ),
  });

  for (const text of [
    renderReport(
      createBehaviourReport(artifact, reviewDeterministically(artifact)),
    ),
    renderInventory(artifact.head),
  ]) {
    assert.ok(text.includes('`["\\u0020\\u0020", "a\\u0020\\u0020b"]`'));
    assert.ok(text.includes('`joined.contains("\\u0020\\u0020")`'));
  }
});

test("Swift possible branches end saved-read wording before a later assertion", (t) => {
  const cwd = repository(t, {
    [PATH]: simple(`let before = app.staticTexts["Status"].label
    if changed { app.buttons["Read"].tap() }
    XCTAssertEqual(before, "idle")`),
  });

  assert.deepEqual(captureSuite({ cwd, ref: "HEAD" }).tests[0]?.expectations, [
    '`before` equals "idle"',
  ]);
});

test("Swift direct returns in loops make following outcomes possible through nested loops", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
    func testDirect() { for item in items { return }; XCTAssertTrue(app.staticTexts["Tail"].exists) }
    func testNested() { for item in items { for other in others { return } }; XCTAssertTrue(app.staticTexts["Tail"].exists) }
  }`,
  });

  assert.deepEqual(
    captureSuite({ cwd, ref: "HEAD" }).tests.map(
      ({ expectations }) => expectations,
    ),
    [['the "Tail" text may be shown'], ['the "Tail" text may be shown']],
  );
});

test("Swift numeric wait arguments never become targets in any literal spelling", (t) => {
  const body = [
    "5",
    "-5",
    "1_000",
    "1e3",
    "1e-3",
    "0x10",
    "0b10",
    "0o10",
    "0x1p2",
  ]
    .map((value) => `app.waitForIdle(${value})`)
    .join("\n");

  const cwd = repository(t, { [PATH]: simple(body) });
  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.deepEqual(fact.steps, []);
  assert.match(JSON.stringify(fact.readability), /no outcome could be read/);
  assert.deepEqual(fact.expectations, []);
});

function acceptSwift(
  cwd: string,
  tests: { id: string; expectations: string[] }[],
): void {
  write(cwd, {
    ".behaviorproof/catalogue.json": JSON.stringify(
      tests.map((fact, at) => ({
        key: `read-${at}`,
        feature: "Reading",
        given: "the app is open",
        when: "read",
        then: fact.expectations,
        testIds: [fact.id],
      })),
    ),
  });
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "accept");
  git(cwd, "branch", "-f", "main", "HEAD");
}

for (const unread of [
  (source: string) => source.replace("XCTestCase", "ImportedBase"),
  (source: string) => `#if os(macOS)\n${source}\n#endif`,
]) {
  test(`Swift unread class IDs survive a later PR: ${unread("XCTestCase")}`, (t) => {
    const source = simple('app.buttons["Read"].tap(); XCTAssertTrue(true)');
    const cwd = repository(t, { [PATH]: source });
    const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
    acceptSwift(cwd, [fact]);
    const first = capture(cwd, { [PATH]: unread(source) });
    assert.equal(
      createBehaviourReport(first, reviewDeterministically(first)).hardFailure,
      false,
    );
    assert.ok(
      first.head.unparsed?.some(
        ({ scope }) =>
          scope?.kind === "class" && scope.testIds?.includes(fact.id),
      ),
    );
    git(cwd, "branch", "-f", "main", "HEAD");
    const second = capture(cwd, { "Sources/app.swift": "let version = 2" });
    parseCaptureArtifact(second);
    assert.equal(second.base.tests.length, 0);

    const report = createBehaviourReport(
      second,
      reviewDeterministically(second),
    );

    assert.equal(report.hardFailure, false);
    assert.doesNotMatch(
      renderReport(report),
      /no longer exist|Behaviours no longer pinned/,
    );
    git(cwd, "branch", "-f", "main", "HEAD");

    const removed = capture(cwd, {
      [PATH]: unread(source.replace(/func testReadsText[\s\S]*?\n {4}}/, "")),
    });

    assert.equal(
      createBehaviourReport(removed, reviewDeterministically(removed))
        .hardFailure,
      true,
    );
  });
}

test("Swift known no-op helpers assert nothing and unread calls keep outcomes unknown", (t) => {
  const bodies = [
    "print(self.name)",
    "sleep(self.delay)",
    "request(self.url)",
    "poll(self.noop)",
    "let callback = self.noop; poll(callback)",
    "let callback = self.noop; callback()",
    "let value = self.name; print(value)",
    "forward(self.url)",
    "poll(self.never)",
    "poll(noop)",
  ];

  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
    ${bodies.map((body, at) => `func testEmpty${at}() { ${body} }`).join("\n")}
    func noop() {}
    func never() { if false { XCTAssertTrue(true) } }
    func forward(_ value: String) { print(value) }
  }`,
  });

  for (const [at, fact] of captureSuite({ cwd, ref: "HEAD" }).tests.entries()) {
    const unread = ![0, 1, 6, 7].includes(at);
    assert.equal(
      fact.readability.deductions.find(({ principle }) => principle === "P7")
        ?.reason,
      unread
        ? "no outcome could be read"
        : "asserts nothing, so no outcome can be read from the test",
    );
    assert.equal(
      fact.orientation.deductions.some(({ principle }) => principle === "P3"),
      !unread,
    );
    assert.equal(
      fact.orientation.deductions.find(({ principle }) => principle === "P2")
        ?.reason,
      "no user or product action could be read",
    );
  }
});

test("Swift asserting callbacks follow the class chain and aliases without reading their outcomes", (t) => {
  const cwd = repository(t, {
    [PATH]: `class Base: XCTestCase {
    func check() { verify() }
    func verify() { XCTAssertTrue(true) }
  }
  class ReadingUITests: Base {
    func testBound() { poll(self.check) }
    func testSaved() { let callback = self.check; poll(callback) }
    func testCalled() { let callback = self.check; callback() }
    func testSelf() { let testCase = self; poll(testCase) }
    func testMixed() { poll(self.check); XCTAssertTrue(app.staticTexts["Ready"].exists) }
    func testExpected() { XCTExpectFailure(); XCTAssertTrue(false) }
    func testBare() { poll(check) }
    func testAlias() { let testCase = self; poll(testCase.check) }
    func testForward() { forward(self.check) }
    func forward(_ callback: () -> Void) { poll(callback) }
  }`,
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.equal(facts.length, 9);

  for (const [at, fact] of facts.entries()) {
    assert.equal(
      fact.readability.deductions.find(({ principle }) => principle === "P7")
        ?.reason,
      at === 4 ? "some outcomes could not be read" : "no outcome could be read",
      fact.title,
    );
    assert.ok(
      fact.orientation.deductions.every(({ principle }) => principle !== "P3"),
    );
  }

  assert.deepEqual(facts[4]?.expectations, ['the "Ready" text is shown']);
});

test("Swift unread helper calls stay unknown across target boundaries and deleted support files", (t) => {
  const source = `class ReadingUITests: XCTestCase {
    func testFree() { checkResponse(self.response) }
    func testType() { ReceiptPage.verify(self.response) }
    func testInstance() { let page = ReceiptPage(); page.verify() }
    func testCallback() { poll(checkResponse) }
    func testDirect() { checkResponse(self.response); XCTAssertTrue(true) }
    func testMissing() { missing(self.response) }
    func testOtherTarget() { otherCheck(self.response) }
    func testProduction() { productionCheck(self.response) }
    func testComment() { commented(self.response) }
    func testPrint() { print(self.name) }
    func testSleep() { sleep(self.delay) }
    func testSameFile() { localNoop(self.response) }
    func localNoop(_ response: String) {}
  }`;

  const cwd = repository(t, {
    [PATH]: source,
    "AppUITests/Support/Receipt.swift":
      "func checkResponse(_ value: String) {}\nstruct ReceiptPage { static func verify(_ value: String) {} }\n// func commented() {}",
    "OtherUITests/Support.swift": "func otherCheck(_ value: String) {}",
    "Sources/App.swift": "func productionCheck(_ value: String) {}",
  });

  write(cwd, {
    "AppUITests/Untracked.swift": "func missing(_ value: String) {}",
  });
  const suite = captureSuite({ cwd, ref: "HEAD" });
  assert.equal(suite.tests.length, 12);

  for (const [at, fact] of suite.tests.entries()) {
    const unread = at < 9 && at !== 4;
    assert.equal(
      fact.readability.deductions.find(({ principle }) => principle === "P7")
        ?.reason,
      unread
        ? "no outcome could be read"
        : at === 4
          ? undefined
          : "asserts nothing, so no outcome can be read from the test",
    );
    assert.equal(
      fact.orientation.deductions.some(({ principle }) => principle === "P3"),
      at >= 9,
    );
  }

  git(cwd, "rm", "AppUITests/Support/Receipt.swift");
  git(cwd, "commit", "-m", "remove support");

  const artifact = captureRepository({
    cwd,
    baseRef: "main",
    headRef: "HEAD",
    prBody: "",
  });

  parseCaptureArtifact(artifact);
  assert.equal(
    artifact.base.tests[0]?.readability.deductions.find(
      ({ principle }) => principle === "P7",
    )?.reason,
    "no outcome could be read",
  );
  assert.match(
    artifact.head.tests[0]?.readability.deductions.find(
      ({ principle }) => principle === "P7",
    )?.reason ?? "",
    /no outcome could be read/,
  );
});

test("Swift unread edits use the existing unread status and empty-suite wording", (t) => {
  const cwd = repository(t, {
    [PATH]: simple("print(self.name)").replace("XCTestCase", "ImportedBase"),
  });

  const artifact = capture(cwd, {
    [PATH]: simple("print(self.other)").replace("XCTestCase", "ImportedBase"),
  });

  const report = createBehaviourReport(
    artifact,
    reviewDeterministically(artifact),
  );

  assert.equal(report.hardFailure, false);

  for (const enforcement of ["advisory", "blocking"] as const) {
    const status = commitStatusDescription(report, {
      enforcement,
      approved: false,
      green: enforcement === "advisory",
    });

    assert.match(status, /unread test file changed/i);
    assert.doesNotMatch(status, /no E2E proof changed/);
  }

  const record = renderReport(report);
  assert.match(record, /no E2E tests were captured/);
  assert.doesNotMatch(record, /no Playwright/);
  const inventory = renderInventory(artifact.head);
  assert.match(inventory, /No E2E tests were captured/);
  assert.doesNotMatch(inventory, /Playwright/);
});

test("Swift long names and composed phrases fit the artifact schema", (t) => {
  const name = "Ab".repeat(2025);

  const cwd = repository(t, {
    [PATH]: `#if os(macOS)
    class ${name}: XCTestCase { func testRead() { XCTAssertTrue(true) } }
    #endif
    class ImportedUITests: ${name}Base { func testRead() { XCTAssertTrue(true) } }
    class ${name}UITests: XCTestCase { func test${name}() { XCTAssertTrue(true) } }
    class BoundsUITests: XCTestCase {
      /// ${"word ".repeat(1200)}
      func testTitle() { XCTAssertTrue(true) }
      func ${name}() { app.buttons["Read"].tap() }
      func testHelper() { ${name}(); XCTAssertTrue(true) }
      func testSetup() { app.launchArguments = [${Array.from({ length: 40 }, () => '"' + "x".repeat(140) + '"').join(",")}]; XCTAssertTrue(true) }
      func testOutcome() { XCTAssertTrue(${Array.from({ length: 40 }, (_, at) => `app.staticTexts["${at}${"x".repeat(140)}"].exists`).join(" || ")}) }
    }`,
  });

  const artifact = capture(cwd, { "Sources/app.swift": "let version = 2" });
  parseCaptureArtifact(artifact);
  assert.ok(artifact.head.tests.length >= 5);
  assert.match(
    renderReport(
      createBehaviourReport(artifact, reviewDeterministically(artifact)),
    ),
    /Whole suite/,
  );
});

test("Swift helper lookup reads thousands of names with one file listing per ref", (t) => {
  const calls = Array.from({ length: 10_000 }, (_, at) => `check${at}()`).join(
    "; ",
  );

  const cwd = repository(t, {
    [PATH]: simple(calls),
    "AppUITests/Other.swift": simple(calls).replace(
      "ReadingUITests",
      "OtherUITests",
    ),
    "AppUITests/Support.swift":
      'func check9999() { fatalError("capture must not run this") }',
  });

  const tracePath = path.join(cwd, ".git", "capture-trace");

  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      'import { captureSuite } from "./src/capture.ts"; process.stdout.write(JSON.stringify(captureSuite({cwd:process.argv[1],ref:"HEAD"})));',
      cwd,
    ],
    { encoding: "utf8", env: { ...process.env, GIT_TRACE: tracePath } },
  );

  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  const suite = JSON.parse(result.stdout);
  assert.equal(suite.tests.length, 2);

  for (const fact of suite.tests)
    assert.equal(
      fact.readability.deductions.find(
        (item: { principle: string }) => item.principle === "P7",
      )?.reason,
      "no outcome could be read",
    );
  const trace = readFileSync(tracePath, "utf8");
  assert.equal(
    trace
      .split("\n")
      .filter((line) =>
        /ls-tree -r -z --name-only --full-tree HEAD$/.test(line),
      ).length,
    1,
  );
});

test("Swift local helpers in passed closures stay unread while unused closures assert nothing", (t) => {
  const cwd = repository(t, {
    [PATH]: `class ReadingUITests: XCTestCase {
      func testTrailing() { poll { checkResponse(response) } }
      func testInline() { poll({ checkResponse(response) }) }
      func testSaved() { let callback = { checkResponse(response) }; poll(callback) }
      func testKeyword() { poll(check: checkResponse) }
      func testUnused() { let callback = { checkResponse(response) } }
      func testPrint() { poll { print(self.name) } }
    }`,
    "AppUITests/Support.swift": "func checkResponse(_ value: String) {}",
  });

  const facts = captureSuite({ cwd, ref: "HEAD" }).tests;
  assert.equal(facts.length, 6);

  for (const [at, fact] of facts.entries()) {
    assert.deepEqual(fact.expectations, []);
    assert.equal(
      fact.readability.deductions.find(({ principle }) => principle === "P7")
        ?.reason,
      at !== 4
        ? "no outcome could be read"
        : "asserts nothing, so no outcome can be read from the test",
      fact.title,
    );
  }
});

test("a Swift expected failure that asserts nothing still says so", (t) => {
  const cwd = repository(t, {
    [PATH]:
      "import XCTest\nfinal class KnownUITests: XCTestCase {\n" +
      "    func testKnownBug() {\n" +
      '        XCTExpectFailure("known bug")\n' +
      '        app.buttons["Go"].tap()\n' +
      "    }\n}\n",
  });

  const fact = captureSuite({ cwd, ref: "HEAD" }).tests[0]!;
  assert.ok(
    fact.orientation.deductions.some((item) => item.principle === "P3"),
  );
  assert.match(
    fact.readability.deductions.find((item) => item.principle === "P7")
      ?.reason ?? "",
    /asserts nothing/,
  );
});

test("Swift new tests and their own helper have no shared-code change", (t) => {
  const before = simple("XCTAssertTrue(app.exists)");

  const after = simple(
    "XCTAssertTrue(app.exists)",
    `
    let FAKE_KEY_SEED = "seed"
    func dictate() { XCTAssertEqual(FAKE_KEY_SEED, "seed") }
    func testDictatesText() { dictate() }
  `,
  );

  const result = capture(repository(t, { [PATH]: before }), { [PATH]: after });
  assert.equal(
    result.testChanges.some((change) => change.testId === `file:${PATH}`),
    false,
  );
  assert.ok(result.testChanges.some((change) => change.status === "added"));
});

for (const [name, support, body] of [
  ["direct helper", "func helper() { XCTAssertTrue(true) }", "helper()"],
  [
    "transitive helper",
    "func helper() { second() }\nfunc second() { XCTAssertTrue(true) }",
    "helper()",
  ],
  ["constant", "let seed = true", "XCTAssertTrue(seed)"],
  [
    "setup",
    "override func setUp() { XCTAssertTrue(true) }",
    "XCTAssertTrue(app.exists)",
  ],
  ["unattributed statement", "print(true)", "XCTAssertTrue(app.exists)"],
] as const)
  test(`Swift surviving tests retain changed ${name} support`, (t) => {
    const before = simple(body, support);
    const after = simple(body, support.replace("true", "false"));

    const result = capture(repository(t, { [PATH]: before }), {
      [PATH]: after,
    });

    assert.ok(
      result.testChanges.some((change) => change.testId === `file:${PATH}`),
    );
  });

for (const extra of [
  "let callback = self.other",
  "let callback = { print(1) }",
  'let selector = NSSelectorFromString("helper")',
])
  test(`Swift uncertain references keep whole-file support: ${extra}`, (t) => {
    const before = simple(
      `XCTAssertTrue(app.exists); ${extra}`,
      "func helper() { XCTAssertTrue(true) }",
    );

    const result = capture(repository(t, { [PATH]: before }), {
      [PATH]: before.replace("XCTAssertTrue(true)", "XCTAssertTrue(false)"),
    });

    assert.ok(
      result.testChanges.some((change) => change.testId === `file:${PATH}`),
    );
  });

for (const [support, body] of [
  ["func testLogin(as user: String) { print(1) }", 'testLogin(as: "x")'],
  ["func testable(_ n: Int) { print(1) }", "testable(1)"],
  ["static func testData() { print(1) }", "Self.testData()"],
  ["override func invokeTest() { print(1) }", ""],
  ["override func record(_ issue: XCTIssue) { print(1) }", ""],
  ["let first = 0, second = 1", "XCTAssertEqual(second, 1)"],
  ["let server = startServer(port: 1)", ""],
] as const)
  test(`Swift automatic and named support stays counted: ${support}`, (t) => {
    const before = simple(body, support);

    const result = capture(repository(t, { [PATH]: before }), {
      [PATH]: simple(body, support.replace("1", "2")),
    });

    assert.ok(
      result.testChanges.some(({ testId }) => testId === `file:${PATH}`),
    );
  });

for (const member of [
  "override func setUp() {}",
  "override func invokeTest() {}",
])
  test(`Swift added automatic support stays counted: ${member}`, (t) => {
    const result = capture(repository(t, { [PATH]: simple("") }), {
      [PATH]: simple("", member),
    });

    assert.ok(
      result.testChanges.some(({ testId }) => testId === `file:${PATH}`),
    );
  });

test("Swift duplicate support names keep whole-file counting", (t) => {
  const before =
    simple("XCTAssertTrue(app.exists)", "func helper() { print(1) }") +
    "\nfunc helper() { print(0) }";

  const result = capture(repository(t, { [PATH]: before }), {
    [PATH]: before.replace("print(1)", "print(2)"),
  });

  assert.ok(result.testChanges.some(({ testId }) => testId === `file:${PATH}`));
});
