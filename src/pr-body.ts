import type { BehaviourDeclaration } from "./types.js";

// The Given/When/Then grammar. A PR declaration and a spec entry are the same
// sentence in two places, so both are read here.
const GIVEN_WHEN_THEN = /^Given\s+(.+?),\s*when\s+(.+?),\s*then\s+(.+?)\.?$/i;

// A short template label, such as "Behaviour change:" or "**Change:**".
const LABEL = /^\*{0,2}[^:*\n]{1,40}\*{0,2}:\*{0,2}\s*/;

// A line that says no behaviour changes. It opens with "None", "Nothing",
// "Nothing changes" or "No behaviour change", in either spelling and with or
// without a final "s". Then the line ends, or a reason follows after
// punctuation or an en or em dash, or a hyphen or double hyphen after a
// space, then a space or the end of the line. "None for ...", "None of ...",
// "None-x", "None -x" and "None ---" stay unread.
const NO_CHANGE_OPENER = String.raw`(?:none|nothing(?:\s+changes)?|no\s+behaviou?r\s+changes?)`;
const NO_CHANGE_REASON = String.raw`(?:$|[.!;:]|\s*[—–]|\s+-{1,2}(?:\s|$))`;

// Or it names where nothing changes: "None", "Nothing changes" or "No
// behaviour change", then "in", an optional "the" and one or two words, then
// the end of the line or a final full stop, as in "None in SampleApp.".
// Nothing may follow the scope, so "None in CLI but faster." and "None in
// checkout; API requests now return 429." stay unread. Bare "Nothing" takes
// no scope, so "Nothing in the cart." stays unread.
const NO_CHANGE_SCOPED = String.raw`(?:none|nothing\s+changes|no\s+behaviou?r\s+changes?)\s+in(?:\s+the)?(?:\s+[^\s.!;:,—–]+){1,2}\.?$`;

const NO_BEHAVIOUR_CHANGE = new RegExp(
  `^(?:${NO_CHANGE_OPENER}${NO_CHANGE_REASON}|${NO_CHANGE_SCOPED})`,
  "i",
);

export function parseGivenWhenThen(
  line: string,
): BehaviourDeclaration | undefined {
  const match = GIVEN_WHEN_THEN.exec(line.trim());

  if (!match) return undefined;

  const proof = /\s+Proof\s*(?::|—)\s*(.+)$/i.exec(match[3]!);

  const then = match[3]!
    .split(/\s+and\s+/i)
    .map((expectation) => expectation.trim())
    .filter(Boolean);

  if (!then.length) return undefined;

  return {
    given: match[1]!.trim(),
    when: match[2]!.trim(),
    then,
    ...(proof ? { statedProof: proof[1]!.trim() } : {}),
  };
}

function section(body: string, heading: string): string {
  const headingPattern = new RegExp(`^##\\s+${heading}\\s*$`, "im");
  const match = headingPattern.exec(body);

  if (!match) return "";
  const rest = body.slice(match.index + match[0].length);
  const nextHeading = /^##\s+/m.exec(rest);

  return (nextHeading ? rest.slice(0, nextHeading.index) : rest).trim();
}

// "None. Given ..., when ..., then ..." still declares a change: the
// Given/When/Then after the opener is read, not dropped.
function declarationAfterOpener(
  line: string,
): BehaviourDeclaration | undefined {
  const givenAt = line.search(/\bgiven\s/i);

  return givenAt > 0 ? parseGivenWhenThen(line.slice(givenAt)) : undefined;
}

type ReadBehaviourLinesResult = {
  declarations: BehaviourDeclaration[];
  unread: string[];
  // A line outside comments says no behaviour changes.
  noBehaviourChange: boolean;
};

function readBehaviourLines(body: string): ReadBehaviourLinesResult {
  const content = section(body, "Behaviour changes");
  const declarations: BehaviourDeclaration[] = [];
  const unread: string[] = [];
  let noBehaviourChange = false;

  if (!content) return { declarations, unread, noBehaviourChange };

  let inComment = false;

  for (const raw of content.split("\n")) {
    const line = raw.replace(/^\s*[-*]\s+/, "").trim();
    const commented = inComment || /<!--|-->/.test(line);

    for (const marker of line.matchAll(/<!--|-->/g)) {
      inComment = marker[0] === "<!--";
    }

    // Preserve every declaration already read, including bare Given lines
    // inside comments. Only the new fallback and warnings skip comments.
    const declaration = parseGivenWhenThen(line);

    if (declaration) {
      declarations.push(declaration);
      continue;
    }

    if (commented) continue;
    const unlabelled = line.replace(LABEL, "").trim();
    const labelledDeclaration = parseGivenWhenThen(unlabelled);

    if (labelledDeclaration) declarations.push(labelledDeclaration);
    // A label with nothing after it, such as "None:", is a blank template line.
    else if (!unlabelled) continue;
    else if (
      NO_BEHAVIOUR_CHANGE.test(line) ||
      NO_BEHAVIOUR_CHANGE.test(unlabelled)
    ) {
      const after = declarationAfterOpener(unlabelled);

      if (after) declarations.push(after);
      else noBehaviourChange = true;
    } else unread.push(line);
  }

  return { declarations, unread, noBehaviourChange };
}

export function parseBehaviourDeclarations(
  body: string,
): BehaviourDeclaration[] {
  return readBehaviourLines(body).declarations;
}

export function unreadBehaviourLines(body: string): string[] {
  return readBehaviourLines(body).unread;
}

// True when the Behaviour changes section says no behaviour changes, and
// declares no Given/When/Then line and leaves no line unread beside it.
export function declaresNoBehaviourChange(body: string): boolean {
  const { declarations, unread, noBehaviourChange } = readBehaviourLines(body);

  return noBehaviourChange && !declarations.length && !unread.length;
}

export function parseE2ESupportChanges(body: string): string[] {
  const content = section(body, "E2E support changes");

  if (!content || /^none\.?$/i.test(content)) return [];

  return content
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean);
}
