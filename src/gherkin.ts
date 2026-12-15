import { createHash } from "node:crypto";

import { MAX_TEXT } from "./artifact.js";
import { stableTestId, titleDeduction } from "./extract.js";
import { isPlainKey } from "./spec.js";
import type {
  CdcScenario,
  Deduction,
  TestFact,
  UnparsedTest,
} from "./types.js";

// The Cucumber adapter's reader (.agents/ARCHITECTURE.md, "Reading a
// `.feature` file"). It reads Gherkin as text, English keywords only, and
// never runs or reads step definitions.

export type ReadFeature =
  | {
      parses: true;
      facts: TestFact[];
      unparsed: UnparsedTest[];
      cdc: CdcScenario[];
      // The step counts of scenarios left out because they carry more steps,
      // Background steps included, than `maxSteps`. They are never built, so
      // a long Background costs once, not once per scenario.
      tooManySteps: number[];
    }
  // A file in another language, or one that does not follow Gherkin's
  // structure, is not read at all: its one entry names the first problem.
  | {
      parses: false;
      facts: [];
      unparsed: [UnparsedTest];
      cdc: [];
      tooManySteps: [];
    };

export function isFeaturePath(path: string): boolean {
  return path.toLowerCase().endsWith(".feature");
}

// Gherkin's English block keywords and their synonyms.
const HEADERS = {
  Feature: "feature",
  "Business Need": "feature",
  Ability: "feature",
  Rule: "rule",
  Background: "background",
  Scenario: "scenario",
  Example: "scenario",
  "Scenario Outline": "scenario",
  "Scenario Template": "scenario",
  Examples: "examples",
  Scenarios: "examples",
} as const;

type Header = (typeof HEADERS)[keyof typeof HEADERS];

const HEADER = new RegExp(`^(${Object.keys(HEADERS).join("|")}):(.*)$`, "s");
const STEP = /^(Given|When|Then|And|But|\*) /;
const KEYWORD = /^(Given|When|Then|And|But|\*) ?/;
const LANGUAGE = /^#\s*language\s*:\s*([a-zA-Z\-_]+)\s*$/;
const DOC_STRING = /^("""|```)/;

// A table row's cells, as Cucumber splits them: `\` escapes the character
// after it, so `\|` is cell text, and text after the last pipe is no cell.
function cellCount(row: string): number {
  return row.replace(/\\./g, "").split("|").length - 2;
}

// A Background or a scenario as written: from its own tags to the line
// before the next block, and the indent of its keyword.
type Block = { start: number; end: number; indent: string; steps: string[] };

type Container = { name: string; tags: string[]; background?: Block };

type Scenario = Block & {
  line: number;
  name: string;
  tags: string[];
  rule?: Container;
  // How many Examples blocks the scenario has, and how many rows they hold
  // under their header rows. Cucumber runs a scenario once per row, so one
  // with Examples but no rows never runs.
  examples: number;
  exampleRows: number;
};

// Where the reader is in Gherkin's grammar. Gherkin reads a line by what
// may come next, so the same text is a step in one place and description
// in another.
type State =
  | "start"
  | "feature"
  | "rule"
  | "background"
  | "scenario"
  | "steps"
  | "examples"
  | "table";

// The headers each state accepts. Any other header is description where
// description may stand, and refuses the file elsewhere.
const NEXT: Record<State, readonly Header[]> = {
  start: ["feature"],
  feature: ["background", "scenario", "rule"],
  rule: ["background", "scenario", "rule"],
  background: ["scenario", "rule"],
  scenario: ["scenario", "rule", "examples"],
  steps: ["scenario", "rule", "examples"],
  examples: ["scenario", "rule", "examples"],
  table: ["scenario", "rule", "examples"],
};

const DESCRIBED: ReadonlySet<State> = new Set([
  "feature",
  "rule",
  "background",
  "scenario",
  "examples",
]);

class NotGherkin {
  constructor(
    readonly line: number,
    readonly reason: string,
  ) {}
}

const DOES_NOT_PARSE =
  "feature file does not parse, so its scenarios cannot be read";

function languageReason(code: string): string {
  const shown = code.length > 32 ? `${code.slice(0, 32)}…` : code;

  return `feature file is in language "${shown}", and capture reads English keywords only, so its scenarios cannot be read`;
}

type ParseResult = { feature: Container; scenarios: Scenario[] };

// One pass over the lines, refusing the whole file at the first line
// Gherkin's grammar refuses, so no step is silently lost.
function parse(lines: string[]): ParseResult {
  let state: State = "start";
  let feature: Container | undefined;
  let rule: Container | undefined;
  let open: Block | undefined;
  let tags: string[] = [];
  let tagsStart: number | undefined;
  let docString: { delimiter: string; line: number } | undefined;
  // The arguments of the last step, in order: one data table and one doc
  // string at most, as Cucumber allows.
  let args: ("table" | "doc")[] = [];
  // The cell count of the table being read. Cucumber refuses a table whose
  // rows differ, so the file never loads.
  let width: number | undefined;
  const scenarios: Scenario[] = [];

  const close = (index: number) => {
    if (open) open.end = tagsStart ?? index;
    open = undefined;
  };

  const startBlock = (index: number, raw: string): Block => {
    close(index);
    const indent = raw.slice(0, raw.length - raw.trimStart().length);
    open = { start: tagsStart ?? index, end: lines.length, indent, steps: [] };

    return open;
  };

  lines.forEach((raw, index) => {
    const line = raw.trim();

    const refuse = (): never => {
      throw new NotGherkin(index + 1, DOES_NOT_PARSE);
    };

    if (docString) {
      if (line.startsWith(docString.delimiter)) docString = undefined;

      return;
    }

    if (!line) return;

    if (line.startsWith("#")) {
      const language =
        state === "start" && tagsStart === undefined
          ? LANGUAGE.exec(line)?.[1]
          : undefined;

      if (language !== undefined && language !== "en")
        throw new NotGherkin(index + 1, languageReason(language));

      return;
    }

    if (line.startsWith("@")) {
      tagsStart ??= index;

      // Cucumber's split: a comment starts at whitespace before `#`, every
      // `@` starts a tag, and a tag that holds whitespace refuses the file.
      for (const item of line.split(/\s#/, 1)[0]!.split("@")) {
        const tag = item.trimEnd();

        if (!tag) continue;

        if (/\s/.test(tag)) refuse();
        tags.push(`@${tag}`);
      }

      return;
    }

    const header = HEADER.exec(line);

    // SAFETY: HEADER captures only keys used to build its pattern from HEADERS.
    const kind = header
      ? HEADERS[header[1] as keyof typeof HEADERS]
      : undefined;

    const examplesHere = kind !== "examples" || open === scenarios.at(-1);

    if (kind && NEXT[state].includes(kind) && examplesHere) {
      if (kind === "background" && tagsStart !== undefined) refuse();
      const name = header![2]!.trim();

      if (kind === "feature") {
        feature = { name, tags };
      } else if (kind === "rule") {
        close(index);
        rule = { name, tags };
      } else if (kind === "background") {
        (rule ?? feature!).background = startBlock(index, raw);
      } else if (kind === "scenario") {
        scenarios.push(
          Object.assign(startBlock(index, raw), {
            line: index + 1,
            name,
            tags,
            ...(rule ? { rule } : {}),
            examples: 0,
            exampleRows: 0,
          }),
        );
      } else {
        scenarios.at(-1)!.examples += 1;
      }

      state = kind;
      width = undefined;
      // An Examples block's tags are dropped: an outline is one test.
      tags = [];
      tagsStart = undefined;

      return;
    }

    if (tagsStart !== undefined) refuse();

    const row = (): void => {
      const cells = cellCount(line);
      width ??= cells;

      if (cells !== width) refuse();
    };

    const unindented = raw.trimStart();

    if (
      STEP.test(unindented) &&
      (state === "background" || state === "scenario" || state === "steps")
    ) {
      open!.steps.push(unindented.trimEnd());
      state = "steps";
      args = [];
      width = undefined;
    } else if (
      line.startsWith("|") &&
      state === "steps" &&
      (args.at(-1) === "table" || !args.includes("table"))
    ) {
      // A data table belongs to the step above it.
      if (args.at(-1) !== "table") args.push("table");
      row();
    } else if (
      line.startsWith("|") &&
      (state === "examples" || state === "table")
    ) {
      // The first row is the header, and each row after it is one run.
      if (state === "table") scenarios.at(-1)!.exampleRows += 1;
      state = "table";
      row();
    } else if (
      DOC_STRING.test(line) &&
      state === "steps" &&
      !args.includes("doc")
    ) {
      args.push("doc");
      docString = { delimiter: line.slice(0, 3), line: index + 1 };
    } else if (!DESCRIBED.has(state)) refuse();
  });

  if (docString) throw new NotGherkin(docString.line, DOES_NOT_PARSE);

  if (tagsStart !== undefined)
    throw new NotGherkin(tagsStart + 1, DOES_NOT_PARSE);

  return { feature: feature ?? { name: "", tags: [] }, scenarios };
}

// A block's lines as written, without the blank lines and comments that
// trail it, so a note above the next block is not part of this one.
function blockLines(lines: string[], block: Block): string[] {
  let end = block.end;

  while (end > block.start) {
    const line = lines[end - 1]!.trim();

    if (line && !line.startsWith("#")) break;
    end -= 1;
  }

  return lines.slice(block.start, end);
}

const SOURCE_LINE_LIMIT = 80;

function sourceBlock(lines: string[], block: Block): string {
  const text = blockLines(lines, block).map((line) =>
    line.startsWith(block.indent) ? line.slice(block.indent.length) : line,
  );

  if (text.length <= SOURCE_LINE_LIMIT) return text.join("\n");

  return [
    ...text.slice(0, SOURCE_LINE_LIMIT),
    `# … ${text.length - SOURCE_LINE_LIMIT} more lines`,
  ].join("\n");
}

type Keyword = "Given" | "When" | "Then";

// `And`, `But` and `*` take the keyword of the step before them, across the
// Backgrounds into the scenario, as Cucumber does for `And` and `But`. `*`
// follows "Proposed wording": Cucumber gives it, and an `And` or `But` after
// it, no keyword type. A first step that is one of them counts as a Given.
export function keywords(steps: string[]): Keyword[] {
  let last: Keyword = "Given";

  return steps.map((step) => {
    const written = KEYWORD.exec(step)![1]!;

    if (written === "Given" || written === "When" || written === "Then")
      last = written;

    return last;
  });
}

function withoutKeyword(step: string): string {
  return step.replace(KEYWORD, "");
}

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const score = (items: Deduction[]) =>
  Math.max(0, 100 - items.reduce((sum, item) => sum + item.points, 0));

// The browser rules a scenario's text can show (docs/PRINCIPLES.md,
// "Backend scenario principles"). An outline placeholder reads as a word.
function grade(
  title: string,
  interactions: string[],
  assertions: string[],
): Pick<TestFact, "orientation" | "readability"> {
  const orientation: Deduction[] = [];

  if (!interactions.length)
    orientation.push({
      points: 30,
      reason: "does not exercise a user or product action",
      principle: "P2",
    });

  if (!assertions.length)
    orientation.push({
      points: 35,
      reason: "does not assert an observable outcome",
      principle: "P3",
    });
  const readability: Deduction[] = [];
  const badTitle = titleDeduction(title.replace(/<[^<>]+>/g, "placeholder"));

  if (badTitle) readability.push(badTitle);

  if (!assertions.length)
    readability.push({
      points: 30,
      reason: "asserts nothing, so no outcome can be read from the test",
      principle: "P7",
    });

  return {
    orientation: { score: score(orientation), deductions: orientation },
    readability: { score: score(readability), deductions: readability },
  };
}

// How much larger than its file a feature's steps may grow once each
// scenario carries its Backgrounds, with a floor for a very small file.
const EXPANSION = 16;
const EXPANSION_FLOOR = 64 * 1024;

function scenarioEdges(
  feature: Container,
  scenario: Scenario,
): Pick<TestFact, "edges" | "needsResults"> {
  const tags = [
    ...feature.tags,
    ...(scenario.rule?.tags ?? []),
    ...scenario.tags,
  ];

  const edges: NonNullable<TestFact["edges"]> = [];

  if (tags.includes("@events")) edges.push("Event");

  if (tags.includes("@http")) edges.push("API");

  return edges.length ? { edges, needsResults: true } : { needsResults: true };
}

export function readFeature(
  path: string,
  source: string,
  maxSteps = Number.POSITIVE_INFINITY,
): ReadFeature {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  let parsed: ReturnType<typeof parse>;

  try {
    parsed = parse(lines);
  } catch (error) {
    if (!(error instanceof NotGherkin)) throw error;

    return {
      parses: false,
      facts: [],
      unparsed: [{ path, line: error.line, reason: error.reason }],
      cdc: [],
      tooManySteps: [],
    };
  }

  const { feature, scenarios } = parsed;

  const suiteOf = (scenario: Scenario) =>
    [feature.name, scenario.rule?.name ?? ""].filter(Boolean);

  // Two scenarios clash exactly when their test IDs would.
  const keyOf = (scenario: Scenario) =>
    stableTestId(path, suiteOf(scenario), scenario.name);

  // Examples with no rows compile to no run in Cucumber, so such a scenario
  // is not a test: it could never be proven.
  const neverRuns = (scenario: Scenario) =>
    scenario.examples > 0 && scenario.exampleRows === 0;

  // `@cdc` is inherited and wins over every other tag.
  const isCdc = (scenario: Scenario) =>
    [
      ...feature.tags,
      ...(scenario.rule?.tags ?? []),
      ...scenario.tags,
    ].includes("@cdc");

  // A `@cdc` scenario has no test ID, so only a test's name can clash: with
  // another test's, or with a `@cdc` scenario's, whose results row would
  // join the test.
  const testNames = new Map<string, number>();
  const cdcNames = new Set<string>();

  for (const scenario of scenarios) {
    if (!scenario.name) continue;
    const key = keyOf(scenario);

    if (isCdc(scenario)) cdcNames.add(key);
    else if (!neverRuns(scenario))
      testNames.set(key, (testNames.get(key) ?? 0) + 1);
  }

  // Each block is hashed once, so a long Background costs once per file.
  const digests = new Map<Block, string>();

  const digest = (block: Block): string => {
    let hash = digests.get(block);

    if (hash === undefined) {
      hash = sha256(blockLines(lines, block).join("\n"));
      digests.set(block, hash);
    }

    return hash;
  };

  const facts: TestFact[] = [];
  const unparsed: UnparsedTest[] = [];
  const cdc: CdcScenario[] = [];
  const tooManySteps: number[] = [];
  // Every scenario carries its own copy of the Background steps, so a small
  // file could grow into a capture too large to write. Past this budget the
  // file is refused whole and named, as an unreadable test file is.
  const budget = EXPANSION * source.length + EXPANSION_FLOOR;
  let expanded = 0;

  for (const scenario of scenarios) {
    const suite = suiteOf(scenario);
    const title = scenario.name;
    const at = { path, line: scenario.line };
    const cdcScenario = isCdc(scenario);

    if (!cdcScenario && neverRuns(scenario)) {
      unparsed.push({
        ...at,
        reason:
          "scenario outline has no example rows, so Cucumber never runs it",
      });
      continue;
    }

    const key = keyOf(scenario);

    const clashes =
      title !== "" &&
      (cdcScenario
        ? testNames.has(key)
        : testNames.get(key)! > 1 || cdcNames.has(key));

    if (clashes) {
      unparsed.push({
        ...at,
        reason:
          "another scenario in this file has the same suite and title, so their test IDs would collide",
      });
      continue;
    }

    if (cdcScenario) {
      cdc.push({ ...at, suite, title });
      continue;
    }

    if (!title) {
      unparsed.push({
        ...at,
        reason: "scenario has no name, so it has no test ID",
      });
      continue;
    }

    // Cucumber runs the Backgrounds only before a scenario with steps.
    const blocks = scenario.steps.length
      ? [feature.background, scenario.rule?.background, scenario].filter(
          (block): block is Block => block !== undefined,
        )
      : [scenario];

    const count = blocks.reduce((sum, block) => sum + block.steps.length, 0);

    if (count > maxSteps) {
      tooManySteps.push(count);
      continue;
    }

    const steps = blocks.flatMap((block) => block.steps);
    expanded += steps.reduce((sum, step) => sum + step.length, 0);

    if (expanded > budget)
      return {
        parses: false,
        facts: [],
        unparsed: [
          {
            path,
            line: 1,
            reason: `feature file repeats its Background under so many scenarios that its steps would be more than ${EXPANSION} times its size, so capture does not read it`,
          },
        ],
        cdc: [],
        tooManySteps: [],
      };
    const kinds = keywords(steps);
    const interactions = steps.filter((_, index) => kinds[index] === "When");
    const assertions = steps.filter((_, index) => kinds[index] === "Then");

    const given = steps
      .filter((_, index) => kinds[index] === "Given")
      .map(withoutKeyword)
      .join(" and ");

    const when = interactions.map(withoutKeyword).join(" and ");
    const then = assertions.map(withoutKeyword);

    const wording =
      steps.every((step) => withoutKeyword(step)) &&
      feature.name &&
      feature.name.length <= MAX_TEXT &&
      given &&
      given.length <= MAX_TEXT &&
      when &&
      when.length <= MAX_TEXT &&
      then.length
        ? { feature: feature.name, given, when, then }
        : undefined;

    const keyTags = scenario.tags.filter((tag) => tag.startsWith("@key:"));
    let keyTag: string | undefined;
    let keyTagIgnored: string | undefined;

    if (keyTags.length > 1) {
      keyTagIgnored =
        "has more than one @key: tag, so it counts as having none";
    } else if (keyTags.length === 1) {
      const value = keyTags[0]!.slice(5);

      if (isPlainKey(value)) keyTag = value;
      else {
        const shown = value.length > 32 ? `${value.slice(0, 32)}…` : value;
        keyTagIgnored = `has the tag @key:${shown}, which is not a plain key (letters, digits, dot, dash, underscore), so it counts as having none`;
      }
    }

    let proposedKey = keyTag
      ? ""
      : title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");

    if (proposedKey.length > 60) {
      const boundary = proposedKey.lastIndexOf("-", 60);
      proposedKey = proposedKey.slice(0, boundary > 0 ? boundary : 60);
    }

    facts.push({
      id: stableTestId(path, suite, title),
      ...at,
      title,
      suite,
      interactions,
      assertions,
      semanticLocators: [],
      steps,
      expectations: assertions.map(withoutKeyword).filter(Boolean),
      ...grade(title, interactions, assertions),
      // A changed Background changes every scenario under it.
      sourceHash: sha256(blocks.map(digest).join("\0")),
      source: sourceBlock(lines, scenario),
      ...scenarioEdges(feature, scenario),
      ...(wording ? { wording } : {}),
      ...(keyTag ? { keyTag } : {}),
      ...(proposedKey ? { proposedKey } : {}),
      ...(keyTagIgnored ? { keyTagIgnored } : {}),
    });
  }

  return { parses: true, facts, unparsed, cdc, tooManySteps };
}
