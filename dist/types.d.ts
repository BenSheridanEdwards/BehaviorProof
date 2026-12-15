import type { JoinedOutcome, JoinedResult, ResultRow } from "./results.js";
export type Deduction = {
    points: number;
    reason: string;
    principle?: string;
};
export type Orientation = {
    score: number;
    deductions: Deduction[];
};
export type TestFact = {
    kind?: "script";
    preferredOutcomes?: string[];
    preconditions?: string[];
    productionModules?: string[];
    importedModules?: string[];
    outcomeChecks?: {
        name: string;
        condition: string;
        failureMessage?: string;
        notOutcome?: true;
    }[];
    guardOutcomesOnly?: true;
    id: string;
    path: string;
    line: number;
    title: string;
    suite: string[];
    testClass?: string;
    interactions: string[];
    assertions: string[];
    assertionCounts?: number[];
    semanticLocators: string[];
    steps: string[];
    setup?: string[];
    stepCounts?: number[];
    stepHelpers?: Record<string, string>;
    expectations: string[];
    literalLines?: Record<string, number>;
    unphrasedOutcomes?: string[];
    orientation: Orientation;
    readability: Orientation;
    sourceHash?: string;
    skipped?: string;
    skipUnknown?: string;
    source?: string;
    edges?: ("Event" | "API")[];
    needsResults?: true;
    keyTag?: string;
    proposedKey?: string;
    wording?: {
        feature: string;
        given: string;
        when: string;
        then: string[];
    };
    keyTagIgnored?: string;
};
export type UnparsedTest = {
    path: string;
    line: number;
    reason: string;
    scope?: {
        kind: "file";
    } | {
        kind: "class";
        name: string;
        testIds?: string[];
    } | {
        kind: "tests";
        testIds: string[];
    };
    changed?: true;
    inSuite?: true;
};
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
    movedTo?: string;
    scriptCodeChanged?: true;
    scriptDiff?: string;
    fileMovedOnly?: true;
};
export type PathChange = {
    path: string;
    status: TestChange["status"];
};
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
export type SpecEntry = {
    key: string;
    feature: string;
    given: string;
    when: string;
    then: string[];
    path: string;
    line: number;
};
export type UnreadSpecEntry = {
    path: string;
    line: number;
    reason: string;
    text: string;
};
export type SpecUnproven = {
    key: string;
    feature: string;
    statement: string;
    reason: string;
    path: string;
    line: number;
};
export type SpecUnstated = {
    key: string;
    feature: string;
    statement: string;
    tests: {
        path: string;
        line: number;
        title: string;
    }[];
};
export type SpecProposal = {
    key: string;
    path: string;
    stated: string;
    proven: string;
};
export type SpecNotCompared = "head tests" | "head catalogue" | "catalogue tests";
export type MeasuredSpec = {
    notCompared?: undefined;
    entries: number;
    proven: number;
    coverage: number;
    unproven: SpecUnproven[];
    unstated: SpecUnstated[];
    proposals: SpecProposal[];
    unread: UnreadSpecEntry[];
};
export type UncomparedSpec = Omit<MeasuredSpec, "notCompared" | "proven" | "coverage"> & {
    notCompared: SpecNotCompared;
    proven?: undefined;
    coverage?: undefined;
};
export type SpecComparison = MeasuredSpec | UncomparedSpec;
export type IgnoredPath = {
    path: string;
    tests: number;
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
    reach?: Record<string, string[]>;
    cdcScenarios?: CdcScenario[];
};
export type UnconfiguredImport = {
    library: string;
    files: number;
};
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
    fileGroups?: ChangedFileGroup[];
    changedFileCount?: number;
    ignoredFileCount?: number;
    e2eFileChanges?: string[];
    base: CapturedRef;
    head: CapturedRef;
    testChanges: TestChange[];
    prBody: string;
    noDescription?: true;
    diffs: SourceDiff[];
    codeChanges?: CapturedPathChange[];
    removedLiterals?: RemovedLiteral[];
    specChanges?: PathChange[];
    githubChanges?: PathChange[];
    unreadSources?: number;
    changedEvidenceUnread?: true;
    changedEvidenceIncomplete?: true;
    changedE2EFile?: boolean;
    narrowedTestScope?: true;
    catalogueEvidence?: {
        changed: boolean;
        newKeys: string[];
    };
    unreadSourcesCap?: number;
    overCaps?: OverCap[];
    refused?: Refusal[];
};
export type RemovedLiteral = {
    path: string;
    line: number;
    value: string;
    retainedFragments?: string[];
    removedLines?: Record<string, number>;
};
export type LiteralFinding = {
    testId: string;
    path: string;
    line: number;
    testLine: number;
    title: string;
    literal: string;
    removedFrom: {
        path: string;
        line: number;
        stringStart?: true;
    };
};
export type ListOverCap = {
    list: "codeChanges" | "specChanges" | "githubChanges" | "testChanges" | "changedFiles" | "baseTestFiles" | "headTestFiles" | "headSpecFiles" | "baseHelperModules" | "headHelperModules" | "baseTests" | "headTests" | "baseUnparsed" | "headUnparsed" | "headCdcScenarios" | "baseCatalogue" | "headCatalogue" | "headSpecs" | "headUnreadSpecs" | "prBody";
    found: number;
    cap: number;
};
export type FieldOverCap = {
    found: number;
    cap: number;
    dropped: number;
} & ({
    list: "baseTests" | "headTests" | "headSpecs";
    field: "text" | "items";
} | {
    list: "baseTestFiles" | "headTestFiles" | "headSpecFiles" | "changedFiles";
    field: "path";
} | {
    list: "baseTestFiles" | "headTestFiles" | "headSpecFiles";
    field: "lines";
} | {
    list: "baseTestFiles" | "headTestFiles" | "headSpecFiles" | "baseHelperModules" | "headHelperModules" | "changedFiles";
    field: "bytes";
    path: string;
});
export type OverCap = ListOverCap | FieldOverCap;
export type Refusal = {
    ref: "base" | "head";
    file: "catalogue" | "config" | "reach";
    reason: string;
} | {
    ref: "base" | "head";
    file: UnreadFile;
    path: string;
    reason: string;
    files?: number;
};
export type UnreadFile = "catalogue" | "config" | "test" | "spec" | "module" | "source" | "change";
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
    source: "declared" | "base" | "inferred" | "capture" | "results" | "assessment";
};
export type ContractVerdict = "code-changed" | "retitled" | "kept" | "journey-changed" | "widened" | "narrowed" | "changed";
export type ContractDiff = {
    added: string[];
    removed: string[];
};
export type ContractDelta = {
    verdict: ContractVerdict;
    running?: "stopped" | "started";
    outcomesUnreadable?: true;
    notRunning?: true;
    mayNotRun?: true;
    didNotRun?: true;
    helperChanged?: true;
    titleChanged: boolean;
    previousTitle: string;
    title: string;
    steps: ContractDiff;
    stepCountChanges?: {
        step: string;
        before: number;
        after: number;
    }[];
    stepHelpers?: Record<string, string>;
    expectations: ContractDiff;
    assertions: ContractDiff;
    assertionCountChanges?: {
        name: string;
        before: number;
        after: number;
    }[];
    checkChanges?: {
        name: string;
        before: string;
        after: string;
    }[];
    breaksContract: boolean;
    summary: string;
};
export type TestPlace = {
    title: string;
    path: string;
    line: number;
};
export type DeletedEntry = {
    key: string;
    statement: string;
    stillProvenBy?: TestPlace;
    waitsFor?: TestPlace;
};
export type ProvedNothing = "skipped" | "skip-unknown" | "failure-guards" | "uncalled-exports" | "no-action" | "no-check" | "no-action-or-check";
export type ChangeRecord = {
    headUnread?: true;
    edges?: {
        lost: string[];
        kept: string[];
    };
    scriptDiff?: string;
    path: string;
    line?: number;
    status: TestChange["status"];
    kind: "test" | "support";
    testKind?: "script";
    title: string;
    was?: {
        statement: string;
        source: "catalogue" | "base-test";
    };
    now?: {
        statement: string;
        source: "catalogue" | "assessment" | "head-test";
    };
    declared: boolean;
    intent?: IntentReview["classification"];
    replacementFound?: boolean;
    stillProvenBy?: TestPlace;
    waitsFor?: TestPlace;
    acceptedEntries?: DeletedEntry[];
    provedNothing?: ProvedNothing;
    removedBehaviour?: true;
    orientation?: Orientation;
    readability?: Orientation;
    contract?: ContractDelta;
    skipped?: string;
    skipUnknown?: string;
    source?: {
        base?: string;
        head?: string;
    };
    codeChanged?: string[];
    results?: JoinedOutcome;
    facts?: TestFact;
};
export type IntentReview = {
    path: string;
    testId: string | null;
    classification: "preserved" | "intentional-change" | "undeclared-change" | "ambiguous";
    prMatches: boolean;
    rationale: string;
    source?: "deterministic";
};
export type AgentAssessment = {
    behaviours: AssessedBehaviour[];
    gaps: CoverageGap[];
    intentReviews: IntentReview[];
};
export type BehaviourEvidence = TestFact;
export type ReportBehaviour = Omit<AssessedBehaviour, "baseTestIds" | "testIds" | "mapping"> & {
    mapping: AssessedBehaviour["mapping"] | "not-proven-yet";
    id: string;
    statement: string;
    testEvidence: BehaviourEvidence[];
    resultsTookProof?: true;
};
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
export type ReportResults = {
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
} | {
    readable: false;
    reason?: string;
};
/**
 * What a caution reason found. `kind` names the finding; `qualification`
 * moves it under "This record is incomplete" when the finding rests on
 * evidence capture could not read. An undeclared change has a `group`, so the
 * caution counts it in one line with the others of its kind.
 */
export type CautionDetail = {
    kind: "incomplete" | "unproven" | "lost" | "disagreement";
    group?: {
        of: "test" | "support" | "unread";
        label: string;
    };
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
    declarationProof?: ({
        declared: number;
        proven: number;
        descriptionUnread?: undefined;
    } | {
        descriptionUnread: true;
        declared?: undefined;
        proven?: undefined;
    }) & {
        unread?: number;
        none?: true;
        noDescription?: true;
    };
    captureIncomplete?: true;
    changedEvidenceUnread?: true;
    headTestsUnread?: true;
    testScopeChanged?: true;
    testScopeNarrowed?: true;
    catalogueEvidence?: {
        changed: boolean;
        newKeys: string[];
    };
    fileGroups?: ChangedFileGroup[];
    changedFileCount?: number;
    ignoredFileCount?: number;
    e2eFileChanges?: string[];
    prDeclaration?: {
        kind: "none";
    };
    catalogueChange?: {
        added: string[];
        changed: string[];
        removed: string[];
    };
    schemaVersion: 1;
    scriptsLeftRecord?: string[];
    reviewRequired: boolean;
    hardFailure: boolean;
    hardFailureReasons: string[];
    cautionDetails?: Record<number, CautionDetail>;
    uncatalogued?: {
        id: string;
        testId?: string;
        title: string;
        path: string;
        line: number;
    }[];
    noBehaviourChangeDeclared?: true;
    literalFindings?: LiteralFinding[];
    waiting?: true;
    results?: ReportResults;
    summary: ReportSummary;
    behaviours: ReportBehaviour[];
    gaps: CoverageGap[];
    signOffGaps?: number;
    testChanges: TestChange[];
    changeRecords: ChangeRecord[];
    intentReviews: IntentReview[];
    unparsed: UnparsedTest[];
    spec?: SpecComparison;
    code?: CodeReport;
    specChanges?: PathChange[];
    githubChanges?: PathChange[];
};
export type ReachEntry = {
    prefix: string;
    keys: string[];
};
export type CodeBehaviour = {
    key: string;
    feature: string;
    statement: string;
    paths: string[];
    tests: {
        path: string;
        line: number;
        title: string;
    }[];
};
export type CodeReport = {
    changes: PathChange[];
    reach: {
        path: string;
        keys: string[];
    }[];
    unmapped: string[];
    reachUnknown?: boolean;
    commentOnly?: string[];
    behaviours: CodeBehaviour[];
    scriptReach?: {
        path: string;
        tests: {
            path: string;
            line: number;
            title: string;
            change?: "added" | "changed";
        }[];
    }[];
    unknownKeys: {
        key: string;
        prefixes: string[];
    }[];
    mapChange?: {
        added: ReachEntry[];
        removed: ReachEntry[];
        changed: (ReachEntry & {
            previousKeys: string[];
        })[];
    };
};
export type ClaimAnswer = "yes" | "no" | "not sure";
export type ClaimCitation = {
    path: string;
    line: number;
};
export type ClaimFinding = {
    question: "claim" | "change";
    quote?: string;
    answer: ClaimAnswer;
    confidence: number;
    reasons: string;
    citations: ClaimCitation[];
};
export type ClaimAssessment = ({
    state: "done";
    provider: string;
    model: string;
    findings: ClaimFinding[];
    dropped: number;
} | {
    state: "unavailable";
    provider: string;
    model: string;
    reason: string;
} | {
    state: "not run";
    provider: string;
    model: string;
    reason: string;
}) & {
    label: "Assessment, not proof";
};
