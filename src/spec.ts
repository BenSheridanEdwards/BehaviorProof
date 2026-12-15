import { byCodeUnit } from "./english.js";
// The spec layer: what the product is meant to do, measured against what the
// suite proves. A spec entry and a catalogue entry are the same sentence with
// the same key; the only difference is whether a test pins it. This module
// reads the spec and joins the two. It never decides a status.
import { canonical, statement } from "./english.js";
import { parseGivenWhenThen } from "./pr-body.js";
import type {
  CapturedRef,
  MeasuredSpec,
  SpecComparison,
  SpecEntry,
  SpecNotCompared,
  SpecProposal,
  SpecUnproven,
  SpecUnstated,
  UnreadSpecEntry,
} from "./types.js";

export const SPEC_DIRECTORY = ".behaviorproof/specs/";

// An accepted behaviour, reduced to what the comparison needs: its key, the
// wording the catalogue accepted, whether its proof verifies, and the tests
// that carry it.
export type ProvenBehaviour = {
  key: string;
  feature: string;
  statement: string;
  complete: boolean;
  tests: { path: string; line: number; title: string }[];
};

export function isSpecPath(path: string): boolean {
  return path.startsWith(SPEC_DIRECTORY) && path.toLowerCase().endsWith(".md");
}

const TITLE = /^#\s+(.+?)\s*$/;
const BEHAVIOURS_HEADING = /^##\s+Behaviours\s*$/i;
const ANY_HEADING = /^#{1,6}\s+/;

// An entry starts at the margin. An indented bullet is an author's note on
// the entry above it, not a behaviour, so it ends the entry and is skipped
// rather than reported as unreadable.
const ENTRY_BULLET = /^[-*]\s+(.*)$/;
const NESTED_BULLET = /^\s+[-*]\s+/;
const KEYED_ENTRY = /^`([^`]+)`\s*:\s*(.+)$/;
const KEY = /^[a-z0-9][a-z0-9._-]*$/i;

export function isPlainKey(text: string): boolean {
  return KEY.test(text);
}

function featureName(path: string, lines: string[]): string {
  for (const line of lines) {
    const title = TITLE.exec(line);

    if (title) return title[1]!;
  }

  return path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
}

type ParseSpecDocumentResult = {
  entries: SpecEntry[];
  unread: UnreadSpecEntry[];
};

/**
 * Reads one spec document. Entries live as list items under a `## Behaviours`
 * heading, each `` `key`: Given …, when …, then … ``. A bullet that is not a
 * readable entry is returned as unread rather than dropped.
 */
export function parseSpecDocument(
  path: string,
  source: string,
): ParseSpecDocumentResult {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const feature = featureName(path, lines);
  const entries: SpecEntry[] = [];
  const unread: UnreadSpecEntry[] = [];
  const seen = new Set<string>();

  const start = lines.findIndex((line) => BEHAVIOURS_HEADING.test(line));

  if (start < 0) return { entries, unread };

  // A bullet may wrap over several lines, so each one is gathered whole
  // before it is read.
  const read = (text: string, line: number): void => {
    const keyed = KEYED_ENTRY.exec(text);

    if (!keyed) {
      unread.push({
        path,
        line,
        reason: "the entry does not start with a `key`: prefix",
        text,
      });

      return;
    }

    const key = keyed[1]!.trim();

    if (!isPlainKey(key)) {
      unread.push({
        path,
        line,
        reason: `"${key}" is not a plain key (letters, digits, dot, dash, underscore)`,
        text,
      });

      return;
    }

    if (seen.has(key)) {
      unread.push({
        path,
        line,
        reason: `the key "${key}" is stated more than once`,
        text,
      });

      return;
    }

    const parsed = parseGivenWhenThen(keyed[2]!);

    if (!parsed) {
      unread.push({
        path,
        line,
        reason: "the entry is not a Given …, when …, then … sentence",
        text,
      });

      return;
    }

    seen.add(key);
    entries.push({ key, feature, ...parsed, path, line });
  };

  let open: { text: string; line: number } | undefined;

  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]!;

    if (ANY_HEADING.test(line)) break;
    const bullet = ENTRY_BULLET.exec(line);

    if (bullet) {
      if (open) read(open.text, open.line);
      open = { text: bullet[1]!.trim(), line: index + 1 };
      continue;
    }

    if (!line.trim() || NESTED_BULLET.test(line)) {
      if (open) read(open.text, open.line);
      open = undefined;
      continue;
    }

    if (open) open.text = `${open.text} ${line.trim()}`;
  }

  if (open) read(open.text, open.line);

  return { entries, unread };
}

/**
 * Joins stated intent to proven behaviour on the key. Every spec entry is
 * proven or unproven; every accepted behaviour no entry names is unstated.
 * A key whose two wordings have drifted becomes a proposal for a person.
 */
export function compareSpec(
  entries: SpecEntry[],
  unread: UnreadSpecEntry[],
  accepted: ProvenBehaviour[],
): MeasuredSpec {
  const acceptedByKey = new Map(
    accepted.map((behaviour) => [behaviour.key, behaviour]),
  );

  const stated = new Set(entries.map((entry) => entry.key));
  const unproven: SpecUnproven[] = [];
  const proposals: SpecProposal[] = [];
  let proven = 0;

  for (const entry of entries) {
    const behaviour = acceptedByKey.get(entry.key);
    const text = statement(entry.given, entry.when, entry.then);

    if (behaviour?.complete) {
      proven += 1;

      if (canonical(behaviour.statement) !== canonical(text))
        proposals.push({
          key: entry.key,
          path: entry.path,
          stated: text,
          proven: behaviour.statement,
        });
      continue;
    }

    unproven.push({
      key: entry.key,
      feature: entry.feature,
      statement: text,
      reason: behaviour
        ? "an accepted behaviour carries this key, but its proof is incomplete"
        : "no accepted behaviour carries this key",
      path: entry.path,
      line: entry.line,
    });
  }

  // A spec that states nothing readable cannot make every proven behaviour
  // unstated; with no intent to compare, the answer is silence.
  // Sorted by key: the unstated list has no natural reading order the way a
  // spec file or a diff does, and a stable one keeps records comparable.
  const unstated: SpecUnstated[] = (entries.length ? accepted : [])
    .filter((behaviour) => behaviour.complete && !stated.has(behaviour.key))
    .sort((left, right) => byCodeUnit(left.key, right.key))
    .map((behaviour) => ({
      key: behaviour.key,
      feature: behaviour.feature,
      statement: behaviour.statement,
      tests: behaviour.tests,
    }));

  return {
    entries: entries.length,
    proven,
    coverage: entries.length
      ? Math.round((proven / entries.length) * 100)
      : 100,
    unproven,
    unstated,
    proposals,
    unread,
  };
}

/** What BehaviorProof could not read when it did not compare the spec. */
export const SPEC_UNREAD: Record<SpecNotCompared, string> = {
  "head tests": "all the head tests",
  "head catalogue": "the head catalogue",
  "catalogue tests": "every test the catalogue names",
};

/**
 * The head's stated intent measured against the accepted behaviours it
 * proves, or nothing when the repository states nothing. When capture did not
 * read the evidence the comparison rests on, every count would rest on it, so
 * the spec is not compared, has no proven count or coverage, and says why
 * (#605).
 */
export function compareHeadSpec(
  head: Pick<CapturedRef, "specs" | "unreadSpecs">,
  accepted: ProvenBehaviour[],
  notCompared: SpecNotCompared | undefined,
): SpecComparison | undefined {
  const entries = head.specs ?? [];
  const unread = head.unreadSpecs ?? [];

  if (!entries.length && !unread.length) return undefined;

  if (!notCompared) return compareSpec(entries, unread, accepted);

  return {
    notCompared,
    entries: entries.length,
    unproven: [],
    unstated: [],
    proposals: [],
    unread,
  };
}

/**
 * The spec wording a person would have to change for the spec to agree with
 * what the suite proves. A proposal, never an edit: the spec carries
 * narrative that belongs to its author.
 */
export function renderSpecProposals(proposals: SpecProposal[]): string {
  const lines = [
    "# Proposed spec changes",
    "",
    "These behaviours are proven, but the spec states them differently. Edit",
    "the spec by hand: it carries narrative this tool must not rewrite.",
    "",
  ];

  for (const proposal of proposals) {
    lines.push(
      `## \`${proposal.key}\` — \`${proposal.path}\``,
      "",
      `- **Stated:** ${proposal.stated}`,
      `- **Proven:** ${proposal.proven}`,
      "",
    );
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
