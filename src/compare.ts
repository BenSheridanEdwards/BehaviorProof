// The compare stage: what the product is meant to do, measured against what
// the suite proves, from one ref and without a pull request. The comparison
// is `compareSpec`, the same call the record makes, and "proven" is
// `proofVerifies`, the same rule the gate applies, so the terminal and the
// record can never disagree. This module only phrases the answer.
import { count, statement, unconfiguredImportNote } from "./english.js";
import { inlineCode, markdownText } from "./markdown.js";
import { proofVerifies } from "./policy.js";
import { compareSpec, SPEC_DIRECTORY, type ProvenBehaviour } from "./spec.js";
import type {
  CapturedRef,
  MeasuredSpec,
  SpecProposal,
  SpecUnproven,
  SpecUnstated,
  SuiteRef,
  TestFact,
  UnconfiguredImport,
  UnreadSpecEntry,
} from "./types.js";

// One ref's answer: the join itself, plus the behaviours that are both stated
// and proven. The comparison counts those; the document names them.
export type SuiteComparison = {
  ref: string;
  spec: MeasuredSpec;
  proven: ProvenBehaviour[];
  unconfiguredImports?: UnconfiguredImport[];
};

function where(place: { path: string; line: number }): string {
  return `\`${inlineCode(`${place.path}:${place.line}`)}\``;
}

/**
 * The accepted behaviours at one ref, each with the tests that carry it and
 * whether its proof verifies. The committed catalogue is the accepted
 * wording, so this needs no model and no base ref.
 */
export function provenBehaviours(captured: CapturedRef): ProvenBehaviour[] {
  const byId = new Map<string, TestFact>(
    captured.tests.map((fact) => [fact.id, fact]),
  );

  return (captured.catalogue ?? []).map((entry) => {
    const evidence = entry.testIds
      .map((id) => byId.get(id))
      .filter((fact): fact is TestFact => fact !== undefined);

    return {
      key: entry.key,
      feature: entry.feature,
      statement: statement(entry.given, entry.when, entry.then),
      // No results here, so a test that needs them is not proven yet and
      // counts as unproven, never as a failure.
      complete: proofVerifies(evidence) === "proof",
      tests: evidence.map((fact) => ({
        path: fact.path,
        line: fact.line,
        title: fact.title,
      })),
    };
  });
}

/**
 * Stated intent joined to proven behaviour at one ref. A repository that
 * states nothing still gets an answer: every count is zero and the document
 * says where a spec would go.
 */
export function compareSuite(captured: SuiteRef): SuiteComparison {
  const accepted = provenBehaviours(captured);

  const spec = compareSpec(
    captured.specs ?? [],
    captured.unreadSpecs ?? [],
    accepted,
  );

  const byKey = new Map(
    accepted.map((behaviour) => [behaviour.key, behaviour]),
  );

  // In spec order, so the list reads the way the spec document does.
  const proven = (captured.specs ?? [])
    .map((entry) => byKey.get(entry.key))
    .filter(
      (behaviour): behaviour is ProvenBehaviour =>
        behaviour !== undefined && behaviour.complete,
    );

  return {
    ref: captured.ref,
    spec,
    proven,
    ...(captured.unconfiguredImports?.length
      ? { unconfiguredImports: captured.unconfiguredImports }
      : {}),
  };
}

function renderUnproven(entry: SpecUnproven): string {
  return [
    `- **${markdownText(entry.statement)}**`,
    `  - \`${inlineCode(entry.key)}\` · ${where(entry)} · ${markdownText(entry.reason, 160)}`,
  ].join("\n");
}

function renderUnstated(entry: SpecUnstated): string {
  return [
    `- **${markdownText(entry.statement)}**`,
    `  - \`${inlineCode(entry.key)}\` · no spec entry states it`,
    ...entry.tests.map(
      (test) => `  - ${where(test)} — "${markdownText(test.title, 140)}"`,
    ),
  ].join("\n");
}

function renderProven(behaviour: ProvenBehaviour): string {
  return [
    `- **${markdownText(behaviour.statement)}**`,
    `  - \`${inlineCode(behaviour.key)}\` · ${markdownText(behaviour.feature, 80)}`,
    ...behaviour.tests.map(
      (test) => `  - ${where(test)} — "${markdownText(test.title, 140)}"`,
    ),
  ].join("\n");
}

function renderProposal(proposal: SpecProposal): string {
  return [
    `- \`${inlineCode(proposal.key)}\` · \`${inlineCode(proposal.path)}\``,
    `  - **Stated:** ${markdownText(proposal.stated)}`,
    `  - **Proven:** ${markdownText(proposal.proven)}`,
  ].join("\n");
}

function renderUnread(entry: UnreadSpecEntry): string {
  return `- ${where(entry)} — ${markdownText(entry.reason, 160)}`;
}

function section(heading: string, note: string, lines: string[]): string {
  if (!lines.length) return "";

  return `\n## ${heading} — ${lines.length}\n\n${note}\n\n${lines.join("\n")}\n`;
}

/**
 * The comparison as a document a person reads in a terminal or commits beside
 * the suite. It lists the proven, the stated but not proven, and the proven
 * but not stated, with spec coverage as its own number.
 */
export function renderComparison(comparison: SuiteComparison): string {
  const { spec } = comparison;

  const hint = comparison.unconfiguredImports?.length
    ? `\n${unconfiguredImportNote(comparison.unconfiguredImports)}\n`
    : "";

  const summary = [
    `**${count(spec.entries, "stated behaviour")}**`,
    `${spec.proven} proven`,
    ...(spec.entries ? [`${spec.coverage}% spec coverage`] : []),
    ...(spec.unstated.length
      ? [`${count(spec.unstated.length, "proven behaviour")} not stated`]
      : []),
    ...(spec.unread.length
      ? [`${count(spec.unread.length, "entry", "entries")} unread`]
      : []),
  ].join(" · ");

  const empty = spec.entries
    ? ""
    : `\n_This repository states no behaviours. Add a Markdown file under \`${SPEC_DIRECTORY}\` with a \`## Behaviours\` heading to say what the product is meant to do._\n`;

  const body = [
    section(
      "Stated but not proven",
      "The spec asks for these and no verified test pins them.",
      spec.unproven.map(renderUnproven),
    ),
    section(
      "Proven but not stated",
      "The suite pins these and no spec entry asks for them.",
      spec.unstated.map(renderUnstated),
    ),
    section(
      "Proven",
      "Stated by the spec and pinned by a test that runs.",
      comparison.proven.map(renderProven),
    ),
    section(
      "Wording has drifted",
      "These are proven, but the spec states them differently. Edit the spec by hand: it carries narrative this tool must not rewrite.",
      spec.proposals.map(renderProposal),
    ),
    section(
      "Unread entries",
      "These bullets sit under a `## Behaviours` heading but cannot be read, so nothing counts them as stated.",
      spec.unread.map(renderUnread),
    ),
  ].join("");

  return `# Spec comparison — \`${inlineCode(comparison.ref)}\`

${summary}

Stated intent measured against the behaviour the suite proves. This comparison is advisory everywhere: it never changes a commit status.
${hint}${empty}${body}
---
_Spec coverage is proven entries over stated entries. It is a fourth number, never blended into test readability, behaviour orientation, or mapping completeness._
`;
}
