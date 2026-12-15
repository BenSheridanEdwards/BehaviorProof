import assert from "node:assert/strict";
import {
  cpSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { tempDir } from "./temp-dir.js";

interface Field {
  id: string;
  type: string;
  attributes?: { label?: string; value?: string };
  validations?: { required?: boolean };
}

const requiredFields = [
  ["intent", "Intent"],
  ["north-star-goal", "North-star goal"],
  ["conflicts", "Conflicts"],
] as const;

const committed = ".github/ISSUE_TEMPLATE";

// JSON is valid YAML and lets us read the forms without a YAML parser dependency.
function formProblems(dir: string): string[] {
  const problems: string[] = [];

  const config: { blank_issues_enabled?: boolean } = JSON.parse(
    readFileSync(path.join(dir, "config.yml"), "utf8"),
  );

  if (config.blank_issues_enabled !== false) {
    problems.push("config.yml: blank_issues_enabled must be false.");
  }

  const forms = readdirSync(dir).filter(
    (file) => file.endsWith(".yml") && file !== "config.yml",
  );

  if (forms.length === 0) problems.push(`${dir}: no issue form exists.`);

  for (const file of forms) {
    const form: { body?: Field[] } = JSON.parse(
      readFileSync(path.join(dir, file), "utf8"),
    );

    for (const [id, label] of requiredFields) {
      const field = form.body?.find((entry) => entry.id === id);

      if (!field) {
        problems.push(`${file}: ${id} is missing.`);
        continue;
      }

      if (field.attributes?.label !== label)
        problems.push(`${file}: ${id} must have label ${label}.`);

      if (field.type !== "textarea" && field.type !== "input")
        problems.push(`${file}: ${id} must accept text.`);

      if (field.validations?.required !== true)
        problems.push(`${file}: ${id} must require an answer.`);

      if (field.attributes && Object.hasOwn(field.attributes, "value"))
        problems.push(`${file}: ${id} must not have a pre-filled value.`);
    }
  }

  return problems;
}

test("every issue form requires an intent, a north-star goal and a conflicts answer", (t) => {
  const dir = tempDir(t, "behaviorproof-forms-");
  cpSync(committed, dir, { recursive: true });

  for (const file of readdirSync(dir).filter((name) => name !== "config.yml")) {
    const target = path.join(dir, file);
    const original = readFileSync(target, "utf8");

    for (const [id] of requiredFields) {
      for (const mutation of ["remove", "optional", "label", "type", "value"]) {
        const form: { body: Field[] } = JSON.parse(original);
        const field = form.body.find((entry) => entry.id === id);
        assert.ok(field);

        if (mutation === "remove")
          form.body = form.body.filter((entry) => entry.id !== id);

        if (mutation === "optional") field.validations = { required: false };

        if (mutation === "label") field.attributes = { label: "Other" };

        if (mutation === "type") field.type = "markdown";

        if (mutation === "value")
          field.attributes = { ...field.attributes, value: "None" };
        writeFileSync(target, JSON.stringify(form));
        assert.ok(
          formProblems(dir).some(
            (problem) => problem.includes(file) && problem.includes(id),
          ),
          `${file}: ${id} must reject ${mutation}`,
        );
      }
    }

    writeFileSync(target, original);
  }
});

test("blank issues stay off", (t) => {
  const dir = tempDir(t, "behaviorproof-forms-");
  cpSync(committed, dir, { recursive: true });

  for (const config of [{ blank_issues_enabled: true }, {}]) {
    writeFileSync(path.join(dir, "config.yml"), JSON.stringify(config));
    assert.ok(
      formProblems(dir).some(
        (problem) =>
          problem.includes("config.yml") &&
          problem.includes("blank_issues_enabled"),
      ),
    );
  }
});

test("a new issue form must also require the three fields", (t) => {
  const dir = tempDir(t, "behaviorproof-forms-");
  cpSync(committed, dir, { recursive: true });

  const form: { body: Field[] } = JSON.parse(
    readFileSync(path.join(dir, "bug.yml"), "utf8"),
  );

  form.body = [];
  writeFileSync(path.join(dir, "third.yml"), JSON.stringify(form));

  for (const [id] of requiredFields) {
    assert.ok(
      formProblems(dir).some(
        (problem) => problem.includes("third.yml") && problem.includes(id),
      ),
    );
  }

  for (const file of readdirSync(dir).filter((name) => name !== "config.yml")) {
    unlinkSync(path.join(dir, file));
  }

  assert.ok(
    formProblems(dir).some((problem) => problem.includes("no issue form")),
  );
});

test("the committed issue forms pass", () => {
  assert.deepEqual(formProblems(committed), []);
  const files = readdirSync(committed);
  assert.ok(files.includes("behaviour.yml"));
  assert.ok(files.includes("bug.yml"));
});
