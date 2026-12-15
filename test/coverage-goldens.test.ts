import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterAll, test } from "vitest";
import { removeRunnerTemps } from "./action-harness.js";
import { buildCoverageState, COVERAGE_STATES } from "./coverage-states.js";

afterAll(removeRunnerTemps);

for (const state of COVERAGE_STATES)
  test(`${state} matches its fixture-shaped record and keeps the gate unchanged`, async () => {
    const result = await buildCoverageState(state);
    const prefix = `docs/proof/dogfood/${state}`;
    assert.equal(
      `${result.md.trimEnd()}\n`,
      readFileSync(`${prefix}.md`, "utf8"),
    );
    assert.equal(result.json, readFileSync(`${prefix}.report.json`, "utf8"));
    assert.equal(
      `${result.status}\n`,
      readFileSync(`${prefix}.status`, "utf8"),
    );
    assert.equal(
      result.json,
      result.before.json,
      "coverage must not enter report.json",
    );
    assert.equal(result.status, result.before.status);
    assert.deepEqual(result.gate, result.before.gate);

    if (state.startsWith("30")) {
      assert.match(
        result.md,
        /No test runs these changed lines: `fixture\/app\/browser\/mute.js:5`/,
      );
      assert.match(
        result.md,
        /Run only in setup, so no test is named: `fixture\/server.mjs:6`/,
      );
      assert.equal(result.status, "success · Advisory: 8 need a look");
    }

    if (state.startsWith("31")) {
      assert.doesNotMatch(result.md, /- No test runs|^- Run only in setup/m);
      assert.match(
        result.md,
        /Observed in setup; per-test execution is unavailable/,
      );
    }

    if (state.startsWith("32")) {
      const raw = result.md
        .replace(/^<!-- behaviorproof-report-page:1 -->\n/m, "")
        .replace(/^> BehaviorProof report · Page 1 of 1\n\n/m, "")
        .replace(/^- \*\*Coverage evidence:\*\*.*\n/m, "");

      assert.equal(`${raw.trimEnd()}\n`, result.before.md);
    }

    if (state.startsWith("33")) {
      assert.match(
        result.before.md,
        /Production code changed; no E2E proof changed\./,
      );
      assert.match(result.md, /## 🧭 BehaviorProof/);
      assert.match(result.md, /^### 🛠️ Code changed under these behaviours$/m);
      assert.match(result.md, /No test runs these changed lines/);
    }
  });
