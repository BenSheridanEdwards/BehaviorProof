import type { JoinedOutcome, JoinedResult, ResultRow } from "./results.js";

// `principle` names the rule in docs/PRINCIPLES.md that the deduction enforces.
export type Deduction = { points: number; reason: string; principle?: string };

export type Orientation = {
  score: number;
  deductions: Deduction[];
};

export type TestFact = {
  kind?: "script";
  preferredOutcomes?: string[];
  preconditions?: string[];
  productionModules?: string[];
  // The production files a script test loads through import, export from,
  // require() or a literal import(). Paths it only names stay out. Absent in
  // captures from older builds, and when there are none.
  importedModules?: string[];
  // Script assertion sources retain values hidden by a human outcome name.
  outcomeChecks?: {
    name: string;
    condition: string;
    failureMessage?: string;
    // A literal, environment, platform or timeout condition. ADR 0019 says
    // it is not an outcome, so it is never counted as proof.
    notOutcome?: true;
  }[];
  // Guards and exported roots remain visible but cannot prove a behaviour.
  guardOutcomesOnly?: true;
  id: string;
  path: string;
  line: number;
  title: string;
  suite: string[];
  // Raw Python or Swift class name, for matching class-scoped unread entries.
  testClass?: string;
  interactions: string[];
  assertions: string[];
  // Written occurrences, parallel to assertions. Absent unless a name repeats.
  assertionCounts?: number[];
  semanticLocators: string[];
  steps: string[];
  // Test-body helpers that take `page` and run before the first step without
  // acting or asserting.
  setup?: string[];
  // Written occurrences, parallel to steps. Absent unless a phrase repeats.
  stepCounts?: number[];
  // The innermost helper each step phrase was first read from. Absent for
  // steps written in the test body, and absent when there are none.
  // Never compared or hashed.
  stepHelpers?: Record<string, string>;
  expectations: string[];
  // Unique literal locations in this test's captured source, for static hints.
  literalLines?: Record<string, number>;
  // State outcomes capture cannot phrase, because the matcher's own option
  // is not a literal boolean. Each names the target, .not and the
  // option, such as `the dialog visible?`. Present only when there is one.
  unphrasedOutcomes?: string[];
  orientation: Orientation;
  readability: Orientation;
  sourceHash?: string;
  // Why this test does not run, when it does not: a skip or fixme modifier,
  // a skipped enclosing suite, a test.skip() call in its body, or one in its
  // suite or file. A test that does not run proves nothing, whatever its
  // code says.
  skipped?: string;
  // Why capture cannot tell whether this test runs: a test.skip() call in
  // its suite or file under a condition capture cannot read. Such a test
  // may not run, so it does not count as proof. Never set with `skipped`.
  skipUnknown?: string;
  // The whole `test(...)` block as written, so the record can show the code
  // its English came from. Bounded; see SOURCE_LINE_LIMIT in extract.
  source?: string;
  edges?: ("Event" | "API")[];
  // The test counts as proof only when test results show it passed. Set by
  // the adapter that captured it, never by config, and never by the
  // Playwright adapter.
  needsResults?: true;
  // The scenario's own single, valid @key: tag. Set only by Cucumber.
  keyTag?: string;
  // The key a Cucumber scenario with no valid @key: tag proposes from its title.
  proposedKey?: string;
  // The scenario’s proposed wording. Set only by the Cucumber reader.
  wording?: { feature: string; given: string; when: string; then: string[] };
  // Why the scenario's @key: tags count as none. Reads after its name.
  keyTagIgnored?: string;
};

export type UnparsedTest = {
  path: string;
  line: number;
  reason: string;
  // Native read failures cover only this scope, never a reason-text match.
  scope?:
    | { kind: "file" }
    | { kind: "class"; name: string; testIds?: string[] }
    | { kind: "tests"; testIds: string[] };
  // An entry in a file the pull request added, modified or renamed: the one
  // entry of a file named like a test that yields no test, that of a test
  // file that does not parse, or an unread test the pull request adds or
  // edits in a file capture reads (#641). The summary line counts their
  // files as test files unread.
  changed?: true;
  // Set beside `changed` when the suite capture at the same ref names the
  // entry too: a test file that does not parse, or an unread test in a
  // file capture reads. The whole-suite count and the inventory keep it,
  // and, as before, it needs no declaration.
  inSuite?: true;
};

// A Cucumber scenario tagged `@cdc`: input to the behaviour assessment only,
// never proof, so it is listed apart from the test facts and has no test ID
// (.agents/ARCHITECTURE.md, "Tags").
export type CdcScenario = {
  path: string;
  line: number;
  suite: string[];
  title: string;
};

export type TestChange = {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  previousPath?: string;
  testId?: string;
  previousTestId?: string;
  title?: string;
  previousTitle?: string;
  // A deleted test in a file the pull request renamed: the file's head path,
  // where an entry capture could not read may hold it (#605).
  movedTo?: string;
  scriptCodeChanged?: true;
  scriptDiff?: string;
  // The test blob is identical. Other changed paths are identical moves or docs.
  fileMovedOnly?: true;
};

// One changed file between the exact refs, with the same closed status set
// test changes use. A rename that crosses a classification edge is recorded
// from that side: moved out becomes deleted, moved in becomes added.
export type PathChange = {
  path: string;
  status: TestChange["status"];
};

// Display details travel with capture, outside report.json.
export type CapturedPathChange = PathChange & {
  movedTo?: string;
  previousPath?: string;
  commentOnly?: true;
};

export type CatalogueEntry = {
  key: string;
  feature: string;
  given: string;
  when: string;
  then: string[];
  testIds: string[];
};

// One behaviour a spec states the product must have, whether or not a test
// proves it yet. Its shape is a catalogue entry's, so "proven" is a join on
// `key`. A team may call the document holding these its PRD.
export type SpecEntry = {
  key: string;
  // The spec document's title, so a reader knows which feature stated this.
  feature: string;
  given: string;
  when: string;
  then: string[];
  path: string;
  line: number;
};

// A line under a spec's `## Behaviours` heading that is not a readable
// entry. It is reported rather than dropped: a spec that quietly loses an
// entry would overstate coverage.
export type UnreadSpecEntry = {
  path: string;
  line: number;
  reason: string;
  text: string;
};

// A spec entry with no verified proof. Stated, not proven.
export type SpecUnproven = {
  key: string;
  feature: string;
  statement: string;
  reason: string;
  path: string;
  line: number;
};

// An accepted behaviour the suite proves that no spec entry asked for.
// Proven, not stated.
export type SpecUnstated = {
  key: string;
  feature: string;
  statement: string;
  tests: { path: string; line: number; title: string }[];
};

// A key whose stated wording and proven wording have drifted apart. The spec
// carries narrative a machine must not rewrite, so this is a proposal for a
// person to apply, never an edit.
export type SpecProposal = {
  key: string;
  path: string;
  stated: string;
  proven: string;
};

// Stated intent measured against proven behaviour. Advisory always: it never
// changes a commit status. Absent from the report when the repository has no
// spec, so a record without one is unchanged.
// The evidence a spec comparison rests on that capture did not read: head
// tests left out past a cap, a head catalogue it refused, or a test an
// accepted entry names in a file with an unread entry (#605).
export type SpecNotCompared =
  | "head tests"
  | "head catalogue"
  | "catalogue tests";

export type MeasuredSpec = {
  notCompared?: undefined;
  entries: number;
  proven: number;
  // Proven spec entries over all spec entries, as a percentage. Kept apart
  // from behaviour orientation, test readability, and mapping completeness:
  // blending them would hide which of the four is short.
  coverage: number;
  unproven: SpecUnproven[];
  unstated: SpecUnstated[];
  proposals: SpecProposal[];
  unread: UnreadSpecEntry[];
};

// A spec the record did not compare, because capture did not read the
// evidence it rests on. It has no proven count and no coverage, and its lists
// are empty, so a reader that iterates them still works.
export type UncomparedSpec = Omit<
  MeasuredSpec,
  "notCompared" | "proven" | "coverage"
> & {
  notCompared: SpecNotCompared;
  proven?: undefined;
  coverage?: undefined;
};

export type SpecComparison = MeasuredSpec | UncomparedSpec;

// A base E2E file that the head `.behaviorproof/config.json` newly ignores.
// Its tests leave the record by an explicit, code-visible config change, and
// the record says so instead of showing them as lost behaviours.
export type IgnoredPath = {
  path: string;
  tests: number;
  // It left because the head config's `scripts` globs no longer select it.
  scriptScope?: true;
};

export type CapturedRef = {
  scriptsConfigured?: true;
  ref: string;
  tests: TestFact[];
  unparsed?: UnparsedTest[];
  catalogue?: CatalogueEntry[];
  newlyIgnored?: IgnoredPath[];
  specs?: SpecEntry[];
  unreadSpecs?: UnreadSpecEntry[];
  // The committed reach map at this ref. Absent when the ref has none.
  reach?: Record<string, string[]>;
  // Head only, and absent when the ref has none.
  cdcScenarios?: CdcScenario[];
};

// Test files at a ref that import a Playwright library playwrightImports
// does not list, counted per library. Suite capture only.
export type UnconfiguredImport = { library: string; files: number };

export type SuiteRef = CapturedRef & {
  unconfiguredImports?: UnconfiguredImport[];
};

export type SourceDiff = {
  path: string;
  patch: string;
};

export type ChangedFileGroup = {
  kind: "ci" | "docs" | "setup" | "other";
  count: number;
  example: string;
  paths?: string[];
};

export type CaptureArtifact = {
  schemaVersion: 1;
  // Bounded display metadata: one count and example for each changed file kind.
  fileGroups?: ChangedFileGroup[];
  changedFileCount?: number;
  ignoredFileCount?: number;
  // Changed E2E paths without a test-change or unread entry.
  e2eFileChanges?: string[];
  base: CapturedRef;
  head: CapturedRef;
  testChanges: TestChange[];
  prBody: string;
  // Present, and true, only when capture was given no pull request
  // description at all, as on a local run. An empty description that was
  // given is still a description, so CI never sets this.
  noDescription?: true;
  diffs: SourceDiff[];
  // Changed production code (glossary: Production code). Absent when none
  // changed, so older artifacts and code-free pull requests look alike.
  codeChanges?: CapturedPathChange[];
  // Removed production strings, with their base locations. Static hints only.
  removedLiterals?: RemovedLiteral[];
  // Changed files under `.behaviorproof/specs/`. Absent when none changed.
  specChanges?: PathChange[];
  // Changed files under `.github/` that are not tests or E2E files. They are
  // not production code. Absent when none changed.
  githubChanges?: PathChange[];
  // How many changed source files capture did not read because there were
  // more than its cap (.agents/ARCHITECTURE.md, "The read bound"). Absent
  // within the cap.
  unreadSources?: number;
  // The exact diff touches unread entries or files capture could not read.
  changedEvidenceUnread?: true;
  changedEvidenceIncomplete?: true;
  changedE2EFile?: boolean;
  narrowedTestScope?: true;
  catalogueEvidence?: { changed: boolean; newKeys: string[] };
  // The source-read cap, only when it is not the default 10,000.
  unreadSourcesCap?: number;
  // The lists capture cut to their caps, each with how many it found
  // (.agents/ARCHITECTURE.md, "The capture caps"). Absent within every cap.
  overCaps?: OverCap[];
  // Committed files capture could not read, each with the first problem
  // found (.agents/ARCHITECTURE.md, "What capture can only count after
  // reading"). Absent when every file read.
  refused?: Refusal[];
};

export type RemovedLiteral = {
  path: string;
  line: number;
  value: string;
  retainedFragments?: string[];
  // Present for multiline strings, even when no checked text has an exact line.
  removedLines?: Record<string, number>;
};

export type LiteralFinding = {
  testId: string;
  path: string;
  line: number;
  testLine: number;
  title: string;
  literal: string;
  removedFrom: { path: string; line: number; stringStart?: true };
};

// A list cut to its cap: the first `cap` entries kept, `found` in all.
export type ListOverCap = {
  list:
    | "codeChanges"
    | "specChanges"
    | "githubChanges"
    | "testChanges"
    | "changedFiles"
    | "baseTestFiles"
    | "headTestFiles"
    | "headSpecFiles"
    | "baseHelperModules"
    | "headHelperModules"
    | "baseTests"
    | "headTests"
    | "baseUnparsed"
    | "headUnparsed"
    | "headCdcScenarios"
    | "baseCatalogue"
    | "headCatalogue"
    | "headSpecs"
    | "headUnreadSpecs"
    | "prBody";
  found: number;
  cap: number;
};

// Entries left out whole because one field was past its cap: `dropped` of
// them, the longest or most of that field `found`, against `cap`.
export type FieldOverCap = { found: number; cap: number; dropped: number } & (
  | { list: "baseTests" | "headTests" | "headSpecs"; field: "text" | "items" }
  | {
      list:
        | "baseTestFiles"
        | "headTestFiles"
        | "headSpecFiles"
        | "changedFiles";
      field: "path";
    }
  | {
      list: "baseTestFiles" | "headTestFiles" | "headSpecFiles";
      field: "lines";
    }
  // Files past capture's read: the largest size found, and its path
  // (.agents/ARCHITECTURE.md, "What capture cannot read whole").
  | {
      list:
        | "baseTestFiles"
        | "headTestFiles"
        | "headSpecFiles"
        | "baseHelperModules"
        | "headHelperModules"
        | "changedFiles";
      field: "bytes";
      path: string;
    }
);

export type OverCap = ListOverCap | FieldOverCap;

// A committed file capture refused: one it read and found not valid, or, with
// a path, one Git could not read whole. `files` counts the files of that kind
// at that ref Git could not read, when more than one did; the path is the
// first (.agents/ARCHITECTURE.md, "What capture cannot read whole").
export type Refusal =
  | {
      ref: "base" | "head";
      file: "catalogue" | "config" | "reach";
      reason: string;
    }
  | {
      ref: "base" | "head";
      file: UnreadFile;
      path: string;
      reason: string;
      files?: number;
    };

export type UnreadFile =
  | "catalogue"
  | "config"
  | "test"
  | "spec"
  | "module"
  | "source"
  | "change";

export type BehaviourDeclaration = {
  statedProof?: string;
  given: string;
  when: string;
  then: string[];
};

export type AssessedBehaviour = {
  key: string;
  feature: string;
  given: string;
  when: string;
  then: string[];
  baseTestIds: string[];
  testIds: string[];
  mapping: "complete" | "partial" | "missing" | "contradictory";
  confidence: "high" | "medium" | "low";
  change: "added" | "modified" | "removed" | "unchanged";
  declaredInPr: boolean;
  rationale: string;
};

export type CoverageGap = {
  severity: "high" | "medium" | "low";
  description: string;
  behaviourKey?: string;
  // `results` is policy's own, for the timeout and failure sentences
  // (.agents/ARCHITECTURE.md, "Results that exist"). No assessment can claim it.
  // `assessment` is policy's too: an assessment claim the capture does not
  // support, dropped and noted, never failed ("Intent and the claims
  // the capture does not support").
  source:
    | "declared"
    | "base"
    | "inferred"
    | "capture"
    | "results"
    | "assessment";
};

export type ContractVerdict =
  | "code-changed"
  | "retitled"
  | "kept"
  | "journey-changed"
  | "widened"
  | "narrowed"
  | "changed";

export type ContractDiff = { added: string[]; removed: string[] };

// The before/after logic check for one modified test: what the test did and
// proved at base versus head, and whether the one-title-one-contract
// principle (P8) still holds.
export type ContractDelta = {
  verdict: ContractVerdict;
  // Set when the test started or stopped running between base and head.
  running?: "stopped" | "started";
  // Set when neither side asserts an outcome capture can read and the body
  // changed, so the outcome cannot be compared.
  outcomesUnreadable?: true;
  // Set when the test does not run at base or head and its checks changed,
  // so the change adds or removes no proof.
  notRunning?: true;
  // Set with notRunning when capture cannot tell whether the test runs at
  // one revision or both, so it may not run.
  mayNotRun?: true;
  // Set when the head commit's results say the test did not run and its
  // checks changed, so the change adds or removes no proof.
  didNotRun?: true;
  // Set on a kept verdict when the test's own code is unchanged but a helper
  // it calls in its own file changed.
  helperChanged?: true;
  titleChanged: boolean;
  previousTitle: string;
  title: string;
  steps: ContractDiff;
  stepCountChanges?: { step: string; before: number; after: number }[];
  // Display-only helper names for added and removed steps.
  stepHelpers?: Record<string, string>;
  expectations: ContractDiff;
  assertions: ContractDiff;
  assertionCountChanges?: { name: string; before: number; after: number }[];
  checkChanges?: { name: string; before: string; after: string }[];
  breaksContract: boolean;
  summary: string;
};

// Where a head test stands in a record: its title and place.
export type TestPlace = { title: string; path: string; line: number };

// One accepted entry a deleted test was in, decided with its own proof
// (#678): its wording, and the head test that proves it now or still waits
// for results. With neither, the entry lost its proof.
export type DeletedEntry = {
  key: string;
  statement: string;
  stillProvenBy?: TestPlace;
  waitsFor?: TestPlace;
};

// What a deleted test lacked at base, so that it proved nothing (#678):
// skipped, a skip state capture could not read, only failure guards, checks
// that read exported functions it never called, no action as the user, no
// checked result, or neither.
export type ProvedNothing =
  | "skipped"
  | "skip-unknown"
  | "failure-guards"
  | "uncalled-exports"
  | "no-action"
  | "no-check"
  | "no-action-or-check";

export type ChangeRecord = {
  // A deleted test the head may still hold, in tests capture could not
  // read. The record makes no claim about it.
  headUnread?: true;
  edges?: { lost: string[]; kept: string[] };
  scriptDiff?: string;
  path: string;
  line?: number;
  status: TestChange["status"];
  kind: "test" | "support";
  testKind?: "script";
  title: string;
  was?: { statement: string; source: "catalogue" | "base-test" };
  now?: { statement: string; source: "catalogue" | "assessment" | "head-test" };
  declared: boolean;
  intent?: IntentReview["classification"];
  replacementFound?: boolean;
  // A deleted test whose behaviour another head test proves now: through
  // its accepted entries (#605), or the same actions and outcomes (#678).
  stillProvenBy?: TestPlace;
  // A lost behaviour's head test that would prove it once its results pass:
  // the record waits on it, so it pins nothing yet (#678).
  waitsFor?: TestPlace;
  // A deleted test in two or more accepted entries: each entry with its own
  // wording and its own proof, in place of the fields above (#678).
  acceptedEntries?: DeletedEntry[];
  // A deleted test that could not prove at base, and the evidence it
  // lacked (#678). It took no proof with it.
  provedNothing?: ProvedNothing;
  // The deterministic review found an established base behaviour with no surviving proof.
  removedBehaviour?: true;
  orientation?: Orientation;
  readability?: Orientation;
  contract?: ContractDelta;
  skipped?: string;
  skipUnknown?: string;
  source?: { base?: string; head?: string };
  // Changed production paths that reach this test's behaviour, when its code
  // changed too. Read by no gate.
  codeChanged?: string[];
  // The joined test-results outcome of the head test, present only when it
  // needs results (.agents/ARCHITECTURE.md, "Not proven yet").
  results?: JoinedOutcome;
  // The head test's own facts, copied from the capture, present only when no
  // shown behaviour holds a test the deterministic build holds, so the
  // headings still judge it ("The grouping the gate reads").
  facts?: TestFact;
};

export type IntentReview = {
  path: string;
  testId: string | null;
  classification:
    | "preserved"
    | "intentional-change"
    | "undeclared-change"
    | "ambiguous";
  prMatches: boolean;
  rationale: string;
  // Set only by the deterministic reviewer, so policy can restate its
  // rationale from the results even after the review was cloned or read
  // back from JSON. A model's review never has it. Absent in older reports.
  source?: "deterministic";
};

export type AgentAssessment = {
  behaviours: AssessedBehaviour[];
  gaps: CoverageGap[];
  intentReviews: IntentReview[];
};

export type BehaviourEvidence = TestFact;

export type ReportBehaviour = Omit<
  AssessedBehaviour,
  "baseTestIds" | "testIds" | "mapping"
> & {
  // `not-proven-yet` is policy's own: a behaviour whose only proof needs test
  // results that have not arrived (.agents/ARCHITECTURE.md, "Not proven
  // yet"). No assessment can claim it.
  mapping: AssessedBehaviour["mapping"] | "not-proven-yet";
  id: string;
  statement: string;
  testEvidence: BehaviourEvidence[];
  // Present only when the assessed mapping was complete and test results took
  // the proof away (.agents/ARCHITECTURE.md, "Results that exist").
  resultsTookProof?: true;
};

// The whole head suite, graded, so the record can say how the suite stands
// and not only how the changed tests do.
export type SuiteSummary = {
  scriptsConfigured?: true;
  tests: number;
  readability: number;
  orientation: number;
  flagged: number;
  skipped: number;
  unread: number;
};

export type ReportSummary = {
  behaviours: number;
  complete: number;
  partial: number;
  missing: number;
  changedTests: number;
  behaviourOrientation: number;
  testReadability: number;
  mappingCompleteness: number;
  suite?: SuiteSummary;
};

/**
 * What the report read for test results, built from the join before any gate
 * decision. A results file read directly has no run or artifact.
 */
export type ReportResults =
  | {
      readable: true;
      runId?: number;
      runUrl?: string;
      attempt?: number;
      workflowPath?: string;
      /** Present with workflowPath: the pull request changes that workflow. */
      workflowChanged?: boolean;
      artifactSha256?: string;
      commitSha?: string;
      joined: JoinedResult[];
      unmatched: ResultRow[];
    }
  | { readable: false; reason?: string };

/**
 * What a caution reason found. `kind` names the finding; `qualification`
 * moves it under "This record is incomplete" when the finding rests on
 * evidence capture could not read. An undeclared change has a `group`, so the
 * caution counts it in one line with the others of its kind.
 */
export type CautionDetail = {
  kind: "incomplete" | "unproven" | "lost" | "disagreement";
  group?: { of: "test" | "support" | "unread"; label: string };
  /** The declaration has no E2E proof at all, so the matching hint applies. */
  noProof?: true;
  /** Where the PR's own words about proof start, shown on their own line. */
  quoteAt?: number;
  /**
   * Where the sentence naming the test a negative outcome's words match
   * starts, shown on its own line.
   */
  matchAt?: number;
  qualification?: "incomplete";
};

export type BehaviourReport = {
  // Display-only declaration counts from deterministic policy; absent in legacy records.
  // With the PR description unread, nothing it declares can be counted, so
  // `descriptionUnread` stands in place of `declared` and `proven` (#605).
  declarationProof?: (
    | { declared: number; proven: number; descriptionUnread?: undefined }
    | { descriptionUnread: true; declared?: undefined; proven?: undefined }
  ) & {
    unread?: number;
    none?: true;
    // No pull request description was given at all, so nothing was checked
    // against one and no change is called undeclared.
    noDescription?: true;
  };
  // Capture hit a limit or could not read evidence.
  captureIncomplete?: true;
  changedEvidenceUnread?: true;
  // Capture left out some or all of the head's tests, past a cap.
  headTestsUnread?: true;
  testScopeChanged?: true;
  // Capture's `narrowedTestScope`: the head config reads fewer tests than the
  // base config (#619). Absent in reports from older captures.
  testScopeNarrowed?: true;
  catalogueEvidence?: { changed: boolean; newKeys: string[] };
  fileGroups?: ChangedFileGroup[];
  changedFileCount?: number;
  ignoredFileCount?: number;
  // Changed E2E paths without a test-change or unread entry.
  e2eFileChanges?: string[];
  // The PR declaration, for display only. It changes no gate.
  prDeclaration?: { kind: "none" };
  catalogueChange?: { added: string[]; changed: string[]; removed: string[] };
  schemaVersion: 1;
  // Script test files the head config's globs no longer select.
  scriptsLeftRecord?: string[];
  reviewRequired: boolean;
  hardFailure: boolean;
  hardFailureReasons: string[];
  // What each caution reason found, keyed by its index in hardFailureReasons,
  // so the caution puts it under a heading that says so. Absent in reports
  // saved before it, and when every reason is a quiet acceptance reason.
  cautionDetails?: Record<number, CautionDetail>;
  // Completely proven behaviours with no accepted catalogue entry, each with
  // the ID the regenerated catalogue adds and the test that proves it. The
  // caution folds them into one line, so their IDs live here. Present only
  // when there is one.
  uncatalogued?: {
    id: string;
    // The test ID of the proving test, as the gate captured it. The record
    // names tests by it. Absent in reports saved before it.
    testId?: string;
    title: string;
    path: string;
    line: number;
  }[];
  // Present, and true, only when the PR description says no behaviour
  // changes, declares none, and a test change is undeclared. No gate reads
  // it; the record names those changes as a disagreement with the
  // description.
  noBehaviourChangeDeclared?: true;
  // Deterministic hints; require a look, never a hard failure.
  literalFindings?: LiteralFinding[];
  // Present, and true, only while the report waits for test results
  // (.agents/ARCHITECTURE.md, "While a report waits").
  waiting?: true;
  // Present only when the report was given results (see
  // .agents/ARCHITECTURE.md, "The `results` block").
  results?: ReportResults;
  summary: ReportSummary;
  behaviours: ReportBehaviour[];
  gaps: CoverageGap[];
  // How many of the gaps ask for sign-off: the deterministic build's, never
  // an assessment's. Present only when there is one. No gate reads it; the
  // short record uses it to tell whether a gap explains the approval box.
  signOffGaps?: number;
  testChanges: TestChange[];
  changeRecords: ChangeRecord[];
  intentReviews: IntentReview[];
  unparsed: UnparsedTest[];
  // Present only when the repository commits a spec.
  spec?: SpecComparison;
  // Present only when production code changed. No gate reads it.
  code?: CodeReport;
  // Present only when a file under `.behaviorproof/specs/` changed. No gate
  // reads it; the record uses it to decide whether the spec sections show.
  specChanges?: PathChange[];
  // Present only when a file under `.github/` that is not an E2E file
  // changed. No gate reads it; the record names the files on one line.
  githubChanges?: PathChange[];
};

// One prefix of the reach map with the keys it names.
export type ReachEntry = { prefix: string; keys: string[] };

// An accepted behaviour whose production code changed while its test did
// not: the product moved and the proof did not.
export type CodeBehaviour = {
  key: string;
  feature: string;
  statement: string;
  // The changed production paths that reach it.
  paths: string[];
  // The head tests that prove it, as provenance.
  tests: { path: string; line: number; title: string }[];
};

// The changed production code and what it reaches, for tools that read
// report.json instead of the record. Present when production code or the
// reach map changed. Computed after every gate decision; no gate reads it.
export type CodeReport = {
  changes: PathChange[];
  // The known catalogue keys each changed path reaches; empty when none.
  reach: { path: string; keys: string[] }[];
  // Changed paths with no accepted reach-map link, leaving out binary and
  // evidence assets. When reachUnknown is true, reach is unknown.
  unmapped: string[];
  // Absent in reports written before capture distinguished an absent map.
  reachUnknown?: boolean;
  // Changed paths where capture found only comments or whitespace changed.
  // They are never unmapped. Absent when there are none.
  commentOnly?: string[];
  behaviours: CodeBehaviour[];
  scriptReach?: {
    path: string;
    // `change` is set for a script test this PR adds or changes, which reaches
    // the path through an import. Absent for an unchanged test.
    tests: {
      path: string;
      line: number;
      title: string;
      change?: "added" | "changed";
    }[];
  }[];
  // Keys in the head reach map that the head catalogue does not have.
  unknownKeys: { key: string; prefixes: string[] }[];
  // How the head reach map differs from the base one. Absent when equal.
  mapChange?: {
    added: ReachEntry[];
    removed: ReachEntry[];
    changed: (ReachEntry & { previousKeys: string[] })[];
  };
};

export type ClaimAnswer = "yes" | "no" | "not sure";

export type ClaimCitation = { path: string; line: number };

export type ClaimFinding = {
  question: "claim" | "change";
  quote?: string;
  answer: ClaimAnswer;
  confidence: number;
  reasons: string;
  citations: ClaimCitation[];
};

export type ClaimAssessment = (
  | {
      state: "done";
      provider: string;
      model: string;
      findings: ClaimFinding[];
      dropped: number;
    }
  | { state: "unavailable"; provider: string; model: string; reason: string }
  | { state: "not run"; provider: string; model: string; reason: string }
) & { label: "Assessment, not proof" };
