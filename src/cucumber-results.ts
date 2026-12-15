import path from "node:path";
import { z } from "zod";
import { keywords, readFeature } from "./gherkin.js";
import { RESULTS_LIMITS, type ResultRow } from "./results.js";

type Step = {
  status: string;
  error_message?: string | undefined;
  duration?: number | undefined;
};

type ReportStep = {
  result: Step;
  keyword?: string | undefined;
  line?: number | undefined;
  hidden?: boolean | undefined;
  embeddings?: { data: string; mime_type: string }[] | undefined;
};

type Element = {
  type: string;
  name: string;
  line: number;
  steps: ReportStep[];
  before?: { result: Step }[] | undefined;
  after?: { result: Step }[] | undefined;
};

type Report = { uri: string; elements: Element[] }[];

type Skipped = { path: string; line: number; reason: string };

type Conversion =
  | { rows: ResultRow[]; skipped: Skipped[] }
  | { refused: string };

const result = z.object({
  status: z.enum(
    "passed failed ambiguous undefined pending skipped".split(" "),
  ),
  error_message: z.string().optional(),
  duration: z.number().int().nonnegative().optional(),
});

const element = z.object({
  type: z.string(),
  name: z.string(),
  line: z.number().int().positive(),
  steps: z.array(
    z.object({
      result,
      keyword: z.string().optional(),
      line: z.number().optional(),
      hidden: z.boolean().optional(),
      embeddings: z
        .array(z.object({ data: z.string(), mime_type: z.string() }))
        .optional(),
    }),
  ),
  before: z.array(z.object({ result })).optional(),
  after: z.array(z.object({ result })).optional(),
});

export const cucumberReportSchema: z.ZodType<Report> = z.array(
  z.object({ uri: z.string().min(1), elements: z.array(element) }),
);

function assertedFields(step: ReportStep): number | undefined {
  const names = new Set<string>();

  for (const attachment of step.embeddings ?? []) {
    if (attachment.mime_type !== "application/vnd.behaviorproof.asserted+json")
      continue;

    try {
      const value = z
        .array(z.string())
        .safeParse(
          JSON.parse(Buffer.from(attachment.data, "base64").toString("utf8")),
        );

      if (value.success) for (const name of value.data) names.add(name);
    } catch {
      // An unreadable attachment provides no asserted fields.
    }
  }

  return names.size ? Math.min(names.size, 1000) : undefined;
}

function stepParts(steps: ReportStep[]): ResultRow["steps"] {
  const visible = steps.filter((step) => !step.hidden);

  if (
    !visible.length ||
    visible.length > 100 ||
    visible.some(
      (step) =>
        !Number.isInteger(step.line) ||
        step.line! < 1 ||
        step.line! > 10_000_000 ||
        !/^(Given|When|Then|And|But|\*)$/.test(step.keyword?.trim() ?? ""),
    )
  )
    return undefined;
  const carried = keywords(visible.map((step) => step.keyword!.trim()));

  return visible.map((step, index) => {
    const status = step.result.status;

    const outcome = ["failed", "ambiguous"].includes(status)
      ? "failed"
      : ["undefined", "pending"].includes(status)
        ? "unbuilt"
        : status === "skipped"
          ? "did-not-run"
          : "passed";

    const asserted =
      carried[index] === "Then" ? assertedFields(step) : undefined;

    return {
      line: step.line!,
      keyword: carried[index]!,
      outcome,
      ...(asserted === undefined ? {} : { asserted }),
    };
  });
}

function scenarioRow(testId: string, file: string, item: Element): ResultRow {
  const steps = [
    ...(item.before ?? []),
    ...item.steps,
    ...(item.after ?? []),
  ].map((step) => step.result);

  const failed = steps.find((step) =>
    ["failed", "ambiguous"].includes(step.status),
  );

  const unbuilt = steps.some((step) =>
    ["undefined", "pending"].includes(step.status),
  );

  const outcome = failed
    ? "failed"
    : unbuilt
      ? "unbuilt"
      : steps.some((step) => step.status === "skipped")
        ? "did-not-run"
        : "passed";

  const row: ResultRow = { testId, path: file, line: item.line, outcome };

  const parts = stepParts(item.steps);

  if (parts) row.steps = parts;

  if (failed?.error_message) row.message = failed.error_message.slice(0, 4096);

  if (steps.some((step) => step.duration !== undefined))
    row.durationMs = Math.round(
      steps.reduce((sum, step) => sum + (step.duration ?? 0), 0) / 1e6,
    );

  return row;
}

export function cucumberRows(
  report: Report,
  readSource: (path: string) => string | undefined,
  cwd = "/",
): Conversion {
  const rows: ResultRow[] = [];
  const skipped: Skipped[] = [];

  for (const feature of report) {
    const uri = feature.uri.replace(/^(file:|classpath:)/, "");
    const file = path.relative(cwd, path.resolve(cwd, uri));

    const outside = path.isAbsolute(file) || /^\.\.([\\/]|$)/.test(file);

    const source = outside ? undefined : readSource(file);
    const captured = readFeature(file, source ?? "");
    const facts = captured.facts;
    const boundaries = [...facts, ...captured.unparsed, ...captured.cdc];
    const lines = (source ?? "").split(/\r?\n/);
    let background: Element["steps"] = [];

    for (const element of feature.elements) {
      if (element.type === "background") {
        background = [
          ...(element.before ?? []).map((step) => ({ ...step, hidden: true })),
          ...element.steps,
          ...(element.after ?? []).map((step) => ({ ...step, hidden: true })),
        ];
        continue;
      }

      const setup = background;
      background = [];

      const fact = facts.find(
        (item) =>
          item.line === element.line ||
          (/^\s*Scenario (Outline|Template):/.test(
            lines[item.line - 1] ?? "",
          ) &&
            element.line > item.line &&
            element.line <= lines.length &&
            !boundaries.some(
              (next) => next.line > item.line && next.line <= element.line,
            )),
      );

      if (!fact || element.type !== "scenario") {
        skipped.push({
          path: file,
          line: element.line,
          reason: outside
            ? "the feature file is outside this repository"
            : "no captured scenario starts at this line",
        });
        continue;
      }

      rows.push(
        scenarioRow(fact.id, file, {
          ...element,
          steps: [...setup, ...element.steps],
        }),
      );

      if (rows.length > RESULTS_LIMITS.rows)
        return { refused: "the Cucumber report exceeds the results row cap" };
    }
  }

  return { rows, skipped };
}
