import type { Deduction } from "./types.js";

const WORD_PATTERN = /^[\p{L}\p{M}\p{N}'’–—-]+$/u;

// The lookbehind starts only at a dot and stops at the previous one, so a
// long word without dots costs one pass.
const DOTTED_IDENTIFIER = /(?<=\p{ID_Start}\p{ID_Continue}*)\.\p{ID_Start}/u;

const ABBREVIATION =
  /^(?:\p{L}+[-–—])?(?:(?:[A-Z]\.)+[A-Z]\.?|Ph\.D\.?|(?:\p{Ll}\.){2,})(?:(?:s|['’]s|[-–—]\p{L}[\p{L}\p{M}-]*)\.?)?$/u;

const AMOUNT = /^(?:\$\p{Nd}+(?:[.,]\p{Nd}+)*|\p{Nd}+(?:[.,]\p{Nd}+)*%)$/u;

// Filenames, domains, product names and leading scenario labels can occur
// as references in prose. A domain ends in a common top-level domain and is
// all lowercase letters, digits and hyphens: `docs.example.com`, `socket.io`.
// A product name is a capitalised word with `.js`: `Node.js`. Member access
// such as `order.total` or `config.js` stays code.
const JSON_FILENAME = /^[\p{L}\p{N}-]+\.json\.?$/u;

const DOMAIN =
  /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|co|uk|gov|edu)\.?$/;

const PRODUCT_NAME = /^[A-Z][A-Za-z0-9]*\.js\.?$/;
const SCENARIO_LABEL = /^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+){2,}:$/u;

const QUOTES = new Set(["'", "’"]);

// Quotes around a word go, also before a sentence's last period ("‘a.k.a.’.");
// an apostrophe inside one ("member's") stays. Scanning in from both ends
// keeps this linear.
function unquote(word: string): string {
  let start = 0;

  while (start < word.length && QUOTES.has(word.charAt(start))) start++;

  const period = word.endsWith(".") ? 1 : 0;
  let end = word.length - period;

  while (end > start && QUOTES.has(word.charAt(end - 1))) end--;

  const inner = word.slice(start, end);

  return period && !inner.endsWith(".") ? `${inner}.` : inner;
}

function proseToken(token: string, first: boolean): boolean {
  const word = unquote(token.replace(/[,:;!?()"“”‘]/g, ""));

  if (word === "+" || word === "&" || AMOUNT.test(word.replace(/\.$/, "")))
    return true;

  return (
    WORD_PATTERN.test(word.replace(/\./g, "")) &&
    !/\p{Ll}\p{M}*\p{Lu}/u.test(word) &&
    (!DOTTED_IDENTIFIER.test(word) ||
      ABBREVIATION.test(word) ||
      JSON_FILENAME.test(word) ||
      DOMAIN.test(word) ||
      PRODUCT_NAME.test(word) ||
      (first && SCENARIO_LABEL.test(token)))
  );
}

export function titleDeduction(title: string): Deduction | undefined {
  const tokens = title.trim().split(/\s+/);

  const codeLike = tokens.some(
    (token, index) => !proseToken(token, index === 0),
  );

  if (codeLike)
    return {
      points: 25,
      reason: "title contains code-like tokens instead of readable prose",
      principle: "P1",
    };

  if (tokens.length < 3)
    return {
      points: 25,
      reason: "title is too short to describe a behaviour",
      principle: "P1",
    };

  return undefined;
}

type BodyGrade = {
  title: string;
  interactions: string[];
  assertions: string[];
  semanticLocators: string[];
  stepCount: number;
  semanticStepCount: number;
  describedAssertions: number;
  nodeAssertCall: boolean;
  implementationAssertion: boolean;
  structuralSelector: boolean;
  arbitraryWait: boolean;
};

export function gradeBody(input: BodyGrade) {
  const {
    title,
    interactions,
    assertions,
    semanticLocators,
    stepCount,
    semanticStepCount,
    describedAssertions,
    nodeAssertCall,
    implementationAssertion,
    structuralSelector,
    arbitraryWait,
  } = input;

  const deductions: Deduction[] = [];

  if (!interactions.length)
    deductions.push({
      points: 30,
      reason: "does not exercise a user or product action",
      principle: "P2",
    });

  // node:assert on a value that is not a Playwright locator is still unread.
  const noAssertionReason = nodeAssertCall
    ? "asserts with node:assert, which capture does not read"
    : undefined;

  if (!assertions.length)
    deductions.push({
      points: 35,
      reason: noAssertionReason ?? "does not assert an observable outcome",
      principle: "P3",
    });

  if (implementationAssertion) {
    deductions.push({
      points: 20,
      reason:
        "asserts implementation state instead of an observable product outcome",
      principle: "P4",
    });
  }

  if (interactions.length && structuralSelector && !semanticLocators.length) {
    deductions.push({
      points: 15,
      reason: "uses structural selectors without a semantic locator",
      principle: "P5",
    });
  }

  const readabilityDeductions: Deduction[] = [];
  readabilityDeductions.push(
    ...readabilityOfSteps(title, stepCount, semanticStepCount),
  );

  if (!assertions.length)
    readabilityDeductions.push({
      points: 30,
      reason: `${noAssertionReason ?? "asserts nothing"}, so no outcome can be read from the test`,
      principle: "P7",
    });
  else if (describedAssertions === 0)
    readabilityDeductions.push({
      points: 30,
      reason: "no asserted outcome could be described in plain English",
      principle: "P7",
    });
  else if (describedAssertions < assertions.length / 2)
    readabilityDeductions.push({
      points: 15,
      reason: "most asserted outcomes cannot be described in plain English",
      principle: "P7",
    });

  if (arbitraryWait)
    readabilityDeductions.push({
      points: 15,
      reason: "waits on arbitrary timing instead of an observable state",
      principle: "P6",
    });

  const score = (items: Deduction[]) =>
    Math.max(0, 100 - items.reduce((sum, item) => sum + item.points, 0));

  return {
    orientation: { score: score(deductions), deductions },
    readability: {
      score: score(readabilityDeductions),
      deductions: readabilityDeductions,
    },
  };
}

function readabilityOfSteps(
  title: string,
  stepCount: number,
  semanticSteps: number,
): Deduction[] {
  const deductions: Deduction[] = [];
  const badTitle = titleDeduction(title);

  if (badTitle) deductions.push(badTitle);

  if (stepCount && semanticSteps / stepCount < 0.5)
    deductions.push({
      points: 20,
      reason: "actions target selectors rather than named product elements",
      principle: "P5",
    });

  return deductions;
}
