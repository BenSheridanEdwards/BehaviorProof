import { parseCatalogue } from "./artifact.js";

export const historyLimit = 1000;

type Snapshot = {
  sha: string;
  date: string;
  subject: string;
  text: string | undefined;
};

type Entry = ReturnType<typeof parseCatalogue>[number];

function wording(entry: Entry): string {
  return `${entry.feature}: Given ${entry.given}, when ${entry.when}, then ${entry.then.join(", ")}`;
}

function change(
  before: Entry | undefined,
  after: Entry | undefined,
): string | undefined {
  if (!before && after) return `added: “${wording(after)}”`;

  if (before && !after) return `removed: “${wording(before)}”`;

  if (!before || !after) return undefined;

  if (wording(before) !== wording(after))
    return `wording changed: was “${wording(before)}”, now “${wording(after)}”`;

  if (
    JSON.stringify([...before.testIds].sort()) !==
    JSON.stringify([...after.testIds].sort())
  )
    return `tests changed: ${before.testIds.length} → ${after.testIds.length} test IDs`;

  return undefined;
}

export function keyHistory(
  key: string,
  snapshots: Snapshot[],
  complete = true,
): string[] {
  let before: Entry | undefined;
  const entries: string[] = [];
  let hasChange = false;
  let startingPoint = !complete;

  for (const snapshot of snapshots) {
    const pr =
      /\(#(\d+)\)$/.exec(snapshot.subject)?.[1] ??
      /^Merge pull request #(\d+)/.exec(snapshot.subject)?.[1];

    const prefix = `- ${snapshot.date} · ${pr ? `#${pr}` : snapshot.sha.slice(0, 7)} · `;
    let after: Entry | undefined;

    try {
      after =
        snapshot.text === undefined
          ? undefined
          : parseCatalogue(JSON.parse(snapshot.text)).find(
              (entry) => entry.key === key,
            );
    } catch {
      entries.unshift(
        `${prefix}the catalogue at this commit could not be read`,
      );
      continue;
    }

    const description = startingPoint ? undefined : change(before, after);

    startingPoint = false;

    if (description) {
      entries.unshift(`${prefix}${description}`);
      hasChange = true;
    }

    before = after;
  }

  return hasChange ? entries : [];
}

export function renderHistory(
  key: string,
  entries: string[],
  notes: string[],
): string {
  const body = entries.length
    ? `# History of \`${key}\`\n\n${entries.join("\n")}`
    : `No accepted change to \`${key}\` in the git history of .behaviorproof/catalogue.json.`;

  return `${[body, ...notes].join("\n\n")}\n`;
}
