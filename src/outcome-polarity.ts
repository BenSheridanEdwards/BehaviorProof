import {
  CAUTION_LINE_LIMIT,
  inlineCode,
  startsCharacterReference,
} from "./markdown.js";
import type { BehaviourDeclaration, TestFact } from "./types.js";

// Word overlap: a PR declaration matched to a test by the words they share.
// It is a guess, so it never counts where the words cannot tell the outcome
// apart: a negative outcome (#610), a test that asserts the opposite (#655),
// or a different control with the same role word (#648). Only the accepted
// catalogue entry, which links the test by ID, proves those.

export const DECLARATION_MATCH_PERCENT = 55;

const STOP_WORDS = new Set([
  ...["a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in"],
  ...["is", "it", "of", "on", "the", "then", "to", "user", "when", "with"],
  ...["not", "they", "them", "their", "this", "that", "has", "have", "can"],
  ...["will", "should", "into", "onto"],
]);

// A role names a kind of control, not which one (#648).
const ROLES =
  "button|link|checkbox|radio|field|textbox|input|tab|menu|option|switch|toggle|combobox|dropdown|slider";

const ROLE = new RegExp(`^(?:${ROLES})$`);

const NEGATIVE =
  /\b(?:not|no|never|none|cannot|without|hidden|hides|disappears|gone|disabled|unchecked|absent|missing|wont|dont|cant|\w+n['’]t)\b/i;

// A captured Playwright assertion of the opposite state, in capture's own
// phrasing: toBeHidden "is hidden", toBeDisabled "is disabled",
// toHaveCount(0) "has 0 items", and .not on every state matcher capture
// phrases ("is not visible", "is not empty", "is not editable", "is not
// present") or on text, value, count, attribute and URL matchers. The state
// words are listed, so a script check that quotes "is not established" is
// not read as one. "is not hidden", "is not disabled" and "not has 0 items"
// say the thing is there and usable, so they never count. Script
// and unit test checks ("does not match") are not state assertions.
const NEGATED =
  /\b(?:is (?:hidden|disabled|not (?:visible|enabled|checked|partly checked|present|on screen|editable|focused|empty))|(?<!not )has (?:0|zero) items?|not (?:shows|holds|has (?!(?:0|zero) items?\b)|carries)|does not (?:become|change))\b/i;

const NO_ITEMS = /(?<!not )\bhas (?:0|zero) items?\b/i;

// .not.toHaveCount(0): at least one is there.
const SOME_ITEMS = /\bnot has (?:0|zero) items?\b/i;

// Words that say how a thing is, not which thing it is.
const STATE_WORDS = new Set([
  ...["visible", "shown", "show", "hidden", "enabled", "disabled", "checked"],
  ...["unchecked", "empty", "present", "focused", "text", "item", "stay"],
  ...["become", "equal", "include", "contain", "reache", "page", "url"],
]);

// Plural-insensitive: "guests" and "guest", "opens" and "open" are one word.
function stem(word: string): string {
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss")
    ? word.slice(0, -1)
    : word;
}

// Role words never count toward a match (#648).
function words(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word))
      .map(stem)
      .filter((word) => !ROLE.test(word)),
  );
}

// The declared outcome without the PR's own note on its proof ("Proof: …
// there is no E2E for the pane"), in any case. The note is not part of the
// outcome, and the catalogue's accepted wording never has it.
export function declaredOutcome(declaration: BehaviourDeclaration): string {
  const outcome = declaration.then.join(" and ");

  return declaration.statedProof
    ? outcome.replace(/\s+Proof\s*(?::|—)[\s\S]*$/i, "")
    : outcome;
}

export function negativeOutcome(declaration: BehaviourDeclaration): boolean {
  return NEGATIVE.test(declaredOutcome(declaration));
}

const unquoted = (text: string) => text.replace(/"[^"]*"|“[^”]*”/g, " ");

// Whether the test checks the opposite of the outcome's state (#655). For
// an outcome that says something is empty, a count of zero agrees and a
// count of at least one is the opposite.
function assertsOpposite(outcome: string, test: TestFact): boolean {
  const about = [...words(outcome)].filter((word) => !STATE_WORDS.has(word));

  // Emptiness is the declared state only after a verb ("the basket is
  // empty"); "the Empty basket button" only names a control.
  const empty =
    /\b(?:is|are|stays?|becomes?|remains?|was|were|be)\s+(?:now\s+|still\s+)?empty\b/i.test(
      outcome,
    );

  const related = test.expectations.filter((expectation) => {
    const named = words(expectation);

    return about.some((word) => named.has(word));
  });

  const opposite = (expectation: string) => {
    const plain = unquoted(expectation);

    if (empty)
      return (
        SOME_ITEMS.test(plain) || (NEGATED.test(plain) && !NO_ITEMS.test(plain))
      );

    return NEGATED.test(plain);
  };

  // The assertions about what the outcome names count; with none about it,
  // every assertion counts. Only a test whose every counted assertion checks
  // the opposite state is refused (#655's own row). A confirmation hidden
  // and then visible, or a spinner hidden beside a visible heading, is not.
  const counted = related.length ? related : test.expectations;

  return counted.length > 0 && counted.every(opposite);
}

const QUOTED_CONTROL = new RegExp(
  `(?:"([^"]+)"|“([^”]+)”)\\s+(${ROLES})e?s?\\b`,
  "gi",
);

const ROLE_WORD = new RegExp(`^(?:${ROLES})e?s?$`, "i");

const NOT_A_NAME =
  /^(?:the|a|an|this|that|each|every|any|its|their|same|other|one|new)$/i;

const lowerWords = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

// A role word after a modal or "to" is a verb: "the user can toggle".
const VERB_LEAD =
  /^(?:can|cannot|will|should|must|may|might|could|would|to|do|does|did)$/i;

// A named control: its name as written, its words, and its role.
type Control = { name: string; words: string[]; role: string };

const control = (name: string, role: string): Control => ({
  name,
  // "sign-in" is the words sign and in, as an assertion's words are.
  words: lowerWords(name),
  // "buttons" and "toggles" are the roles button and toggle.
  role:
    ROLES.split("|").find((known) => role.toLowerCase().startsWith(known)) ??
    role.toLowerCase(),
});

const clean = (token: string) => token.replace(/^[^\w]+|[^\w]+$/g, "");

// The words of one unquoted name before a role word, stop words included,
// back to an article, punctuation or the start.
function wordsBefore(tokens: string[], role: number) {
  const words: string[] = [];
  let article = false;

  for (let at = role - 1; at >= 0 && words.length < 4; at--) {
    const token = tokens[at]!;
    const word = clean(token);

    if (!word || /[,;:.!?"“”]$/.test(token) || /^["“]/.test(token)) break;

    if (NOT_A_NAME.test(word)) {
      article = true;
      break;
    }

    words.unshift(word);
  }

  return { words, article };
}

// "the Sign in button" names Sign in. With no article, only the capitalised
// words just before the role count, so "clicking Save button" names Save.
function nameBefore(tokens: string[], role: number): string[] {
  const { words, article } = wordsBefore(tokens, role);

  if (!words.length || VERB_LEAD.test(words.at(-1)!)) return [];

  let first = article ? 0 : words.length;

  while (
    !article &&
    first > 0 &&
    words[first - 1] !== words[first - 1]!.toLowerCase()
  )
    first--;

  return words.slice(first);
}

const roleTokens = (tokens: string[]) =>
  tokens.flatMap((token, at) =>
    ROLE_WORD.test(clean(token)) ? [{ at, role: clean(token) }] : [],
  );

// The controls the outcome names (#648).
function controlNames(outcome: string): Control[] {
  const quoted = [...outcome.matchAll(QUOTED_CONTROL)].map((match) =>
    control(match[1] ?? match[2] ?? "", match[3] ?? ""),
  );

  const tokens = outcome.split(/\s+/);

  const unquoted = roleTokens(tokens).map(({ at, role }) =>
    control(nameBefore(tokens, at).join(" "), role),
  );

  return [...quoted, ...unquoted].filter(({ words }) => words.length);
}

// What an assertion is about: the words before its verb, never the value
// it expects. `the "Status" text shows "Save"` is about the Status text.
const VERB =
  /\s(?:is|stays|has|shows|holds|carries|not|does|becomes|equals|includes|contains|matches|reaches|changes)\b/;

function subjectOf(expectation: string): string {
  const masked = expectation.replace(/"[^"]*"|“[^”]*”/g, (quote) =>
    "x".repeat(quote.length),
  );

  const at = masked.search(VERB);

  return at < 0 ? expectation : expectation.slice(0, at);
}

// The control an assertion is about: its quoted name, or the words before
// its role word when a step names it without quotes ("the Save draft
// button"). The whole name counts, whether quoted or not.
function subjectControl(subject: string): Control | undefined {
  const quote = /"([^"]+)"|“([^”]+)”/.exec(subject);
  const roles = roleTokens(subject.split(/\s+/));
  const role = roles[0]?.role ?? "";

  if (quote) return control(quote[1] ?? quote[2] ?? "", role);

  if (!roles.length) return undefined;

  const { words } = wordsBefore(subject.split(/\s+/), roles[0]!.at);

  return words.length ? control(words.join(" "), role) : undefined;
}

// The name's words in order, one after another: "Delete account" is not
// "Account delete".
function inOrder(said: string[], name: string[]): boolean {
  return said.some((_, at) =>
    name.every((word, offset) => said[at + offset] === word),
  );
}

const sameName = (a: string[], b: string[]) =>
  a.length === b.length && a.every((word, at) => word === b[at]);

// An assertion's subject is the named control when its whole name, quoted
// or not, is the declared name: a "Save draft" button is not the Save
// button (#662). A subject with no name must hold the name's words in order.
function assertsControl(subject: string, named: Control): boolean {
  const asserted = subjectControl(subject);

  return asserted
    ? sameName(asserted.words, named.words)
    : inOrder(lowerWords(subject), named.words);
}

// Why a word match does not count, if it does not: a control the outcome
// names that no assertion is about (#648), or assertions of the opposite
// state (#655). An action on the control, or a value an assertion expects,
// is not enough to name it.
type Refusal =
  | { kind: "control"; named: Control; asserted?: Control }
  | { kind: "opposite" }
  | { kind: "unsupported" };

function controlRefusal(
  declaration: BehaviourDeclaration,
  test: TestFact,
): Refusal | undefined {
  const subjects = test.expectations.map(subjectOf);

  const named = controlNames(declaredOutcome(declaration)).find(
    (name) => !subjects.some((subject) => assertsControl(subject, name)),
  );

  if (!named) return undefined;

  const asserted = subjects
    .map(subjectControl)
    .find((other) => other?.role === named.role);

  return { kind: "control", named, ...(asserted ? { asserted } : {}) };
}

// A catalogue link establishes attribution independently of the assertion.
export function assertionSupports(
  declaration: BehaviourDeclaration,
  test: TestFact,
): boolean {
  return (
    test.assertions.length > 0 &&
    !negativeOutcome(declaration) &&
    !refusal(declaration, test) &&
    outcomeSupported(declaration, test)
  );
}

function refusal(
  declaration: BehaviourDeclaration,
  test: TestFact,
): Refusal | undefined {
  return (
    controlRefusal(declaration, test) ??
    (assertsOpposite(declaredOutcome(declaration), test)
      ? { kind: "opposite" }
      : canAssociate(declaration, test)
        ? undefined
        : { kind: "unsupported" })
  );
}

// Everything the test says in English: its suite and title, the steps it
// takes, and the outcomes it asserts.
const testWords = (test: TestFact) =>
  words(
    `${test.suite.join(" ")} ${test.title} ${test.steps.join(" ")} ${test.expectations.join(" ")}`,
  );

const share = (expected: Set<string>, evidence: Set<string>) =>
  expected.size
    ? [...expected].filter((word) => evidence.has(word)).length / expected.size
    : 0;

// The PR's Proof note is not part of the declaration (#654).
const declarationWords = (declaration: BehaviourDeclaration) =>
  words(
    `${declaration.given} ${declaration.when} ${declaredOutcome(declaration)}`,
  );

export function wordScore(
  declaration: BehaviourDeclaration,
  test: TestFact,
): number {
  return share(declarationWords(declaration), testWords(test));
}

// The words of what the declaration says the user does or sees: its When
// and its Then, without its Given. For the record's badge and the gate's
// undeclared check only.
export function actionWords(declaration: BehaviourDeclaration): Set<string> {
  return words(`${declaration.when} ${declaredOutcome(declaration)}`);
}

// The declaration's words the test says, for the record's badge only.
export function sharedWords(
  declaration: BehaviourDeclaration,
  test: TestFact,
): Set<string> {
  const evidence = testWords(test);

  return new Set(
    [...declarationWords(declaration)].filter((word) => evidence.has(word)),
  );
}

// A result needs a result message. A locator label or row count says
// nothing about whether the operation it names succeeded.
const SUCCESS =
  /\b(?:succeeds?|succeeded|success(?:ful|fully)?|completes?|completed|completion)\b/i;

const FAILURE = /\b(?:fails?|failed|failure|unsuccessful|error)\b/i;

const UNCERTAIN =
  /\b(?:not|never|no|without|if|may|might|could|would|will|or|neither|pending|incomplete)\b/i;

function resultMessage(phrase: string): string | undefined {
  const visible =
    /^the "([^"]+)" (?:text|heading|status|alert) is visible$/.exec(phrase);

  if (visible) return visible[1];

  const text =
    /^the (?:"([^"]+)" )?(?:status|alert|heading|text) shows "([^"]+)"$/.exec(
      phrase,
    );

  if (!text || !text[2] || !(SUCCESS.test(text[2]) || FAILURE.test(text[2])))
    return undefined;

  return [text[1], text[2]].filter(Boolean).join(" ");
}

function resultSubject(text: string) {
  return lowerWords(text.replace(SUCCESS, " ").replace(FAILURE, " "))
    .filter(
      (word) =>
        ![
          "a",
          "an",
          "the",
          "it",
          "is",
          "was",
          "were",
          "has",
          "been",
          "now",
          "not",
          "or",
          "you",
          "they",
          "see",
        ].includes(word),
    )
    .map(stem);
}

function resultSupported(
  declaration: BehaviourDeclaration,
  test: TestFact,
  claim: string,
): boolean | undefined {
  const success = SUCCESS.test(claim);
  const failure = FAILURE.test(claim);

  if (!success && !failure) return undefined;

  if (success === failure || UNCERTAIN.test(claim)) return false;

  // Only an explicit result can supply the predicate. For "it succeeds",
  // use the action to resolve the referent, never to supply success.
  // A reported status may quote a result followed by a second clause.
  // The result must match the first sentence and the extra clause must
  // also have evidence in the asserted message.
  const status = /^(?:the )?(?:status|alert|heading|text) shows /i;

  const [primary, ...rest] = status.test(claim)
    ? claim.replace(status, "").split(/\s+and\s+/i)
    : [claim];

  const subject = resultSubject(primary!);

  if (!subject.length && /\bpays?\b/i.test(declaration.when))
    subject.push("payment");

  if (!subject.length) return false;

  return matchingMessage(test, subject, rest, success);
}

function matchingMessage(
  test: TestFact,
  subject: ReturnType<typeof resultSubject>,
  rest: string[],
  success: boolean,
) {
  const failure = !success;
  let found = false;

  for (const phrase of test.expectations) {
    const message = resultMessage(phrase);

    if (!message) continue;
    const [first, ...extra] = message.split(/[.!?]\s+/);
    const named = resultSubject(first!);

    if (!sameName(named, subject)) continue;

    if (rest.length) {
      const said = words(extra.join(" "));

      if (
        rest.some(
          (clause) => ![...words(clause)].some((word) => said.has(word)),
        )
      )
        continue;
    }

    const ok = SUCCESS.test(message);
    const failed = FAILURE.test(message);

    if (!SUCCESS.test(first!) && !FAILURE.test(first!)) continue;

    if (ok !== success || failed !== failure || UNCERTAIN.test(message))
      return false;
    found = true;
  }

  return found;
}

// A title and the action can locate a candidate, never supply its result.
// Compare the Then clause with one assertion at a time. Do not combine
// the subject of one check with the state of another.
const PRESENTATION = /\b(?:appear|see|visible|shown|displayed|screen)\b/;

// Only accept literal wording or a narrow, affirmative UI message.
// A title, an action or an unrelated subject cannot supply confirmation.
function directlyAsserted(claim: string, test: TestFact) {
  const normalize = (value: string) =>
    value.trim().replace(/[.]$/, "").replace(/[.]"$/, '"').toLowerCase();

  const target = normalize(claim);

  if (test.expectations.some((value) => normalize(value) === target))
    return true;

  const messages = test.expectations
    .map(resultMessage)
    .filter((message): message is string => Boolean(message));

  if (/^(?:the )?payment is confirmed$/.test(target))
    return (
      messages.some((m) =>
        /^payment (?:received|taken|complete|confirmed)$/i.test(m),
      ) &&
      !messages.some(
        (m) => /payment/i.test(m) && (FAILURE.test(m) || UNCERTAIN.test(m)),
      )
    );
  // A refusal explicitly displayed to the user is evidence of denied entry.

  return (
    target === "entry is refused" && messages.some((m) => /^refused$/i.test(m))
  );
}

// Keep the established title and context tie-breakers for visible prose.
// A related heading can locate a test. It cannot confirm the wording of
// the declaration. Counts, named links and explicit results need evidence.
function canAssociate(declaration: BehaviourDeclaration, test: TestFact) {
  if (test.kind === "script") return true;
  const claim = declaredOutcome(declaration);

  if (
    resultSupported(declaration, test, claim) === undefined &&
    !/\bcan review\b/i.test(claim) &&
    !controlNames(claim).length &&
    test.expectations.some((text) => /" (text|heading) is visible$/.test(text))
  )
    return true;

  return outcomeSupported(declaration, test);
}

function outcomeSupported(declaration: BehaviourDeclaration, test: TestFact) {
  // A test without assertions can still be a partial match. The gate
  // never credits it with proof.
  if (!test.assertions.length) return true;
  const claim = declaredOutcome(declaration);

  if (directlyAsserted(claim, test)) return true;
  const result = resultSupported(declaration, test, claim);

  if (result !== undefined) return result;
  // A visible summary of the requested item can be reviewed. A summary
  // of a different item is not evidence for this declaration.
  const review = /\bcan review (?:the )?([a-z]+)[.!]?$/i.exec(claim);

  if (
    review &&
    test.expectations.some(
      (phrase) =>
        / is visible$/.test(phrase) &&
        inOrder(lowerWords(subjectOf(phrase)), [
          review[1]!.toLowerCase(),
          "summary",
        ]),
    )
  )
    return true;
  const terms = words(claim.replace(/\b\w+['’]s\s+/g, ""));
  const controls = controlNames(claim);
  const visibility = [...terms].some((word) => PRESENTATION.test(word));

  const subject = [...terms].filter(
    (word) => !PRESENTATION.test(word) && !STATE_WORDS.has(word),
  );

  const context = words(declaration.given);
  const specific = subject.filter((word) => !context.has(word));
  const required = new Set(specific.length ? specific : subject);

  return test.expectations.some((phrase) => {
    const target = subjectOf(phrase);

    if (visibility) {
      if (controls.length)
        return (
          (/\bis visible$/.test(phrase) ||
            phrase.startsWith(target + " shows ")) &&
          controls.every((name) => assertsControl(target, name))
        );

      if (!/\bis visible$/.test(phrase)) return false;

      if (!required.size) {
        const roles = roleTokens(claim.split(/\s+/));

        return (
          roles.length > 0 &&
          roles.every(({ role }) =>
            lowerWords(target).includes(role.toLowerCase()),
          )
        );
      }

      return share(required, words(target)) >= DECLARATION_MATCH_PERCENT / 100;
    }
    // A visible control supplies its name, not an operation or state.

    if (/ is visible$/.test(phrase) && roleTokens(target.split(/\s+/)).length)
      return false;
    const asserted = words(phrase);
    // No actor, title or action words contribute here. An undeclared
    // synonym needs a catalogue link rather than a guess.
    const keys = subject.length ? subject : [...terms];

    return share(new Set(keys), asserted) >= DECLARATION_MATCH_PERCENT / 100;
  });
}

// A declaration is matched against everything the test says in English:
// its suite and title, the steps it takes, and the outcomes it asserts.
export function overlap(
  declaration: BehaviourDeclaration,
  test: TestFact,
): number {
  if (negativeOutcome(declaration) || refusal(declaration, test)) return 0;

  return wordScore(declaration, test);
}

// The test a negative outcome's words match, for the record's line only:
// never proof. Main's word score and #648's control refusal decide it, with
// the negative gate lifted. #655's opposite-state check is not run: it reads
// a positive outcome's state, and on a negative one it refuses a test that
// asserts the absence. The record names the test whose words match; it does
// not read whether that test agrees with the declaration.
export function negativeOverlap(
  declaration: BehaviourDeclaration,
  test: TestFact,
): number {
  return controlRefusal(declaration, test) ? 0 : wordScore(declaration, test);
}

// Whether any PR description line BehaviorProof could not read as
// Given/When/Then may still declare a test: enough of the line's words
// appear in what the test says. Then the test is not undeclared for sure.
// Each line is read into words once, and each test once per question.
export function proseDeclares(
  lines: readonly string[],
): (test: TestFact) => boolean {
  const expected = lines.flatMap((line) => {
    const set = words(line);

    return set.size ? [set] : [];
  });

  return (test) => {
    if (!expected.length) return false;

    const evidence = testWords(test);

    return expected.some(
      (set) => share(set, evidence) >= DECLARATION_MATCH_PERCENT / 100,
    );
  };
}

const NAMED_TEST = ". Test ";

const NAMED_TAIL =
  "matches its words. BehaviorProof counts a negative outcome as proven only by an accepted catalogue entry. If this test checks it, accept a catalogue entry with this behaviour's wording that links this test.";

// What the caution escapes in prose, each shown as two characters.
const ESCAPED = /[\\*_[\]<>|]/;

// The shortest a cut title gets before the path gives way.
const TITLE_FLOOR = 40;

// The emitted width of the character at this index of a title (prose),
// escaping included. An "&" that starts a character reference is escaped
// too. Within a title that is cut, it counts as escaped even if the cut
// would end its reference, so the line is never longer than counted.
const size = (text: string, at: number, char: string) =>
  ESCAPED.test(char) || startsCharacterReference(text, at) ? 2 : char.length;

function width(text: string): number {
  let sum = 0;
  let at = 0;

  for (const char of text) {
    sum += size(text, at, char);
    at += char.length;
  }

  return sum;
}

// The title cut, in one pass, to at most `room` emitted characters with
// its ellipsis, ending on a whole word when one ends near the cut.
function fitTitle(title: string, room: number): string {
  if (width(title) <= room) return title;

  let used = 1;
  let end = 0;

  for (const char of title) {
    const emitted = size(title, end, char);

    if (used + emitted > room) break;

    used += emitted;
    end += char.length;
  }

  const space = title.lastIndexOf(" ", end);
  const cut = space > end * 0.6 ? space : end;

  return `${title.slice(0, cut).trimEnd()}…`;
}

// A path keeps its end: "…/basket.spec.ts:2". It sits in a code span, so
// nothing in it is escaped.
const fitPath = (path: string, room: number) =>
  path.length <= room ? path : `…${path.slice(path.length - room + 1)}`;

// The sentence naming the test, on its own caution line. The whole emitted
// Markdown line, "> " and escaping included, is at most CAUTION_LINE_LIMIT
// characters: the budget is computed once, the title gives way first and
// then the path, and the action is always whole.
function namedTest(test: TestFact): string {
  const sentence = (title: string, path: string) =>
    `Test "${title}" (\`${path}\`) ${NAMED_TAIL}`;

  const title = test.title.replace(/\s+/g, " ").trim().replaceAll("`", "'");
  const path = inlineCode(`${test.path}:${test.line}`);

  // Everything but the title and the path, as emitted: "> ", the fixed
  // words, and an empty code span.
  const fixed = "> ".length + sentence("", "").length;
  const room = CAUTION_LINE_LIMIT - fixed;
  const fitted = fitTitle(title, Math.max(room - path.length, TITLE_FLOOR));
  const kept = fitPath(path, Math.max(room - width(fitted), 1));

  return sentence(fitted, kept).slice(0, -1);
}

// Where the sentence naming a negative outcome's matching test starts in its
// refusal, if it names one.
export function namedTestAt(refusal: string): number | undefined {
  return refusal.startsWith(NAMED_TEST) ? 2 : undefined;
}

// The reason the record gives when a declaration has no proof and its words
// alone cannot prove it. It sits before the behaviour ID, which the record
// leaves out of view. `matching` is the test a negative outcome's words
// match (negativeOverlap). Policy cannot tell from English whether that test
// checks the negative, so the line says only that its words match.
export function overlapRefusalReason(
  declaration: BehaviourDeclaration,
  tests: TestFact[],
  matching?: TestFact,
): string {
  if (negativeOutcome(declaration))
    return matching
      ? `. ${namedTest(matching)}`
      : ". BehaviorProof counts a negative outcome as proven only when its accepted catalogue entry links the test";

  // The first test whose words match, and why it does not count.
  const found = tests
    .flatMap((test) =>
      wordScore(declaration, test) >= DECLARATION_MATCH_PERCENT / 100
        ? [refusal(declaration, test)]
        : [],
    )
    .find((reason) => reason !== undefined);

  if (!found) return "";

  const catalogueOnly =
    "so BehaviorProof counts it as proven only when its accepted catalogue entry links the test";

  // One reason, saying what was found.
  if (found.kind === "unsupported")
    return ". The test wording matches, but its assertions do not establish this outcome";

  if (found.kind === "opposite")
    return `. A test matches its words, but its assertions check the opposite state, ${catalogueOnly}`;

  const { named, asserted } = found;

  return asserted
    ? `. A test matches its words, but it asserts the “${asserted.name}” ${asserted.role}, not the “${named.name}” ${named.role}, ${catalogueOnly}`
    : `. A test matches its words, but it does not assert the “${named.name}” ${named.role}, ${catalogueOnly}`;
}
