import { markdownText, inlineCode } from "./markdown.js";
import { statement } from "./english.js";
import { isQuietVerdict } from "./contract.js";
import { scriptWording, shortOutcome } from "./script-wording.js";
import type {
  ChangeRecord,
  ContractDelta,
  CodeReport,
  CapturedPathChange,
} from "./types.js";

function changeLine(label: string, items: string[]): string[] {
  if (!items.length) return [];

  const visible = items.filter(
    (item) => !/^…and \d+ more \(sha256 /.test(item),
  );

  if (!visible.length) return [];

  const shown = visible
    .slice(0, 5)
    .map((item) => markdownText(shortOutcome(item)));

  const rest = visible.length > 5 ? `, and ${visible.length - 5} more` : "";

  return [`  - **${label}:** ${shown.join("; ")}${rest}.`];
}

export function scriptChanges(contract: ContractDelta): string[] {
  const lines = [
    ...(contract.checkChanges ?? [])
      .filter((check) => check.name !== "…")
      .slice(0, 5)
      .map(
        (check) =>
          `  - **Check changed:** ${markdownText(shortOutcome(check.name))}: ${inlineSource(check.before)} → ${inlineSource(check.after)}.`,
      ),
    ...changeLine("Now also checks", contract.expectations.added),
    ...changeLine("No longer checks", contract.expectations.removed),
    ...changeLine("Now also does", contract.steps.added),
    ...changeLine("No longer does", contract.steps.removed),
  ];

  const folded =
    [
      ...contract.expectations.added,
      ...contract.expectations.removed,
      ...contract.steps.added,
      ...contract.steps.removed,
    ].some((item) => /^…and \d+ more \(sha256 /.test(item)) ||
    contract.checkChanges?.some((check) => check.name === "…");

  if (folded)
    lines.push(
      "  - An outcome or step past the first 99 changed; see the file diff for the full change.",
    );

  if (!lines.length) {
    lines.push(
      contract.verdict === "code-changed"
        ? "  - Code changed that capture does not read, so preservation is not proven."
        : contract.stepCountChanges?.length
          ? "  - The script changed its written step counts; its outcomes did not change."
          : contract.verdict === "journey-changed"
            ? "  - The script changed its step order; its outcomes did not change."
            : contract.verdict === "changed" ||
                contract.verdict === "widened" ||
                contract.verdict === "narrowed"
              ? `  - ${contract.summary}`
              : "  - Its captured steps and outcomes did not change.",
    );
  }

  return lines;
}

export function scriptDetails(record: ChangeRecord): string {
  const fact = record.facts;

  if (!fact) return "";

  const lines = [
    "",
    "  <details><summary>All captured steps and outcomes</summary>",
    "",
  ];

  for (const [label, items] of [
    ["Steps", fact.steps],
    ["Outcomes", fact.expectations],
    ["Unphrased outcomes", fact.unphrasedOutcomes ?? []],
  ] as const) {
    if (!items.length) continue;

    lines.push(
      `  **${label}**`,
      "",
      ...items.map((item) => `  - ${markdownText(item, 4000)}`),
      "",
    );
  }

  const highlighted = (fact.preferredOutcomes ?? []).filter(
    (phrase) => !fact.expectations.includes(phrase),
  );

  if (highlighted.length)
    lines.push(
      "  **Human outcomes from the folded remainder**",
      "",
      ...highlighted.map((item) => `  - ${markdownText(item, 4000)}`),
      "",
    );

  if (record.contract) {
    for (const [label, items] of [
      ["Removed outcomes", record.contract.expectations.removed],
      ["Removed steps", record.contract.steps.removed],
    ] as const) {
      const visible = items.filter(
        (item) => !/^…and \d+ more \(sha256 /.test(item),
      );

      if (visible.length)
        lines.push(
          `  **${label}**`,
          "",
          ...visible.map((item) => `  - ${markdownText(item, 4000)}`),
          "",
        );
    }
  }

  const kept: string[] = [];
  let size = 0;

  for (const line of lines) {
    if (size + line.length > 3200) {
      kept.push(
        "",
        "  Further steps and outcomes are in `report.json` and the file diff.",
      );
      break;
    }

    kept.push(line);
    size += line.length + 1;
  }

  kept.push("  </details>", "");

  return kept.join("\n");
}

export function scriptFileLink(record: ChangeRecord, ref = "HEAD"): string {
  const path = record.path.split("/").map(encodeURIComponent).join("/");

  return `[${markdownText(`${record.path}:${record.line ?? 1}`, 4000)}](../blob/${encodeURIComponent(ref)}/${path}#L${record.line ?? 1})`;
}

function inlineSource(source: string): string {
  const safe = source.replace(/\r?\n/g, " ");

  const width =
    Math.max(0, ...(safe.match(/`+/g) ?? []).map((run) => run.length)) + 1;

  const fence = "`".repeat(width);

  return width === 1 ? `${fence}${safe}${fence}` : `${fence} ${safe} ${fence}`;
}

export function scriptIntentChanges(
  record: ChangeRecord,
  contract: ContractDelta,
): string[] {
  // Only a quiet verdict can say nothing captured changed (#606).
  const moved =
    record.status === "renamed" &&
    isQuietVerdict(contract.verdict) &&
    !contract.checkChanges?.length &&
    !contract.steps.added.length &&
    !contract.steps.removed.length &&
    !contract.expectations.added.length &&
    !contract.expectations.removed.length;

  return moved
    ? ["  - The file moved; its captured steps and outcomes did not change."]
    : scriptChanges(contract);
}

export function scriptProofNote(record: ChangeRecord): string {
  const fact = record.facts;

  if (!fact?.guardOutcomesOnly) return "";

  return fact.assertions.some((name) => name !== "failure guard")
    ? "\n  - Not pinned: capture read exported functions without a call from this script."
    : "\n  - Not pinned: it only has failure guards, no asserted outcome.";
}

export function scriptReachSummary(
  code: CodeReport | undefined,
  changes: CapturedPathChange[],
): string[] {
  const comments = new Set(
    changes.flatMap((change) => (change.commentOnly ? [change.path] : [])),
  );

  const reached = code?.scriptReach ?? [];
  const changed = reached.filter((entry) => !comments.has(entry.path));

  const tests = new Set(
    changed.flatMap((entry) => entry.tests.map((test) => test.path)),
  );

  const quiet = reached.length - changed.length;

  return [
    ...(changed.length
      ? [
          `${changed.length} ${changed.length === 1 ? "file" : "files"} changed under ${tests.size} ${tests.size === 1 ? "script test" : "script tests"}`,
        ]
      : []),
    ...(quiet
      ? [
          `${quiet} ${quiet === 1 ? "file" : "files"}: comments only, behaviour unchanged`,
        ]
      : []),
  ];
}

// What the reaching tests say about the change. An unchanged test's checks
// did not move with the code. A test this PR adds or changes has its own
// entry above, which says what it proves.
function reachSentence(tests: { change?: "added" | "changed" }[]): string {
  const changed = tests.filter((test) => test.change).length;
  const unchanged = tests.length - changed;

  if (!changed)
    return `${unchanged === 1 ? "Its checks" : "Their checks"} did not change, so the change is not proven either way.`;

  if (!unchanged)
    return changed === 1
      ? "Its entry above says what it proves."
      : "Their entries above say what they prove.";

  return `${changed === 1 ? "The entry above says what the added or changed test proves" : "The entries above say what the added or changed tests prove"}. ${unchanged === 1 ? "The other test's checks did not change, so it does not prove" : "The other tests' checks did not change, so they do not prove"} the change either way.`;
}

export function scriptReachLines(
  code: CodeReport,
  changes: CapturedPathChange[],
): string[] {
  const comments = new Set(
    changes.flatMap((change) => (change.commentOnly ? [change.path] : [])),
  );

  return (code.scriptReach ?? []).map((entry) => {
    const file = `\`${inlineCode(entry.path)}\``;

    if (comments.has(entry.path))
      return `- ${file}: comments only, behaviour unchanged.`;

    const names = entry.tests
      .slice(0, 5)
      .map(
        (test) =>
          `${markdownText(shortOutcome(test.title))}${test.change ? ` (${test.change} in this PR)` : ""}`,
      );

    const more =
      entry.tests.length > 5 ? `, and ${entry.tests.length - 5} more` : "";

    return `- ${file}: ${names.join("; ")}${more}. ${reachSentence(entry.tests)}
  <details><summary>Reaching script tests</summary>

${entry.tests.map((test) => `  - ${markdownText(test.title)} — \`${inlineCode(test.path)}:${test.line}\``).join("\n")}

  </details>
`;
  });
}

// Old generated catalogue sentences may contain setup guards or failure messages.
// Keep authored wording; repair those sentences from the same captured facts.
export function scriptStatement(
  record: ChangeRecord,
  original: string,
): string {
  const fact = record.facts;

  if (!fact || fact.kind !== "script") return original;

  const stale = [
    ...(fact.preconditions ?? []),
    ...(fact.outcomeChecks ?? []).flatMap((check) =>
      check.failureMessage ? [check.failureMessage] : [],
    ),
  ];

  if (
    original.startsWith(`Given a fresh run, when ${fact.title} runs, then `) &&
    stale.some((phrase) => original.includes(phrase))
  ) {
    const wording = scriptWording(fact);

    return statement(wording.given, wording.when, wording.then);
  }

  return original.replace(/\. and /g, " and ").replace(/\.\.$/, ".");
}
