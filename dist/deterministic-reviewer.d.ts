import { type ProofAnswer, type ResultOutcomes, type TestResults } from "./fact-proof.js";
import type { AgentAssessment, BehaviourDeclaration, CaptureArtifact, CatalogueEntry, IntentReview, TestFact } from "./types.js";
export { DECLARATION_MATCH_PERCENT } from "./outcome-polarity.js";
export declare function declaredTestIds(declaration: BehaviourDeclaration, headCatalogue: CatalogueEntry[], followId?: (id: string) => string): Set<string>;
export declare function declarationMatches(declaration: BehaviourDeclaration, test: TestFact, headCatalogue: CatalogueEntry[], followId?: (id: string) => string): boolean;
export declare function declarationKey(declaration: BehaviourDeclaration): string;
export declare function negativeOutcomeTests(capture: CaptureArtifact, results?: TestResults): (declaration: BehaviourDeclaration) => TestFact | undefined;
type EnglishFromFactResult = {
    given: string;
    when: string;
    then: string[];
};
export declare function englishFromFact(test: TestFact): EnglishFromFactResult;
/** The head test a catalogue test ID resolves to, when it proves. */
export type ProvenBy = (id: string) => TestFact | undefined;
/**
 * The head test that still proves the accepted entry `key`, or every entry
 * without one, after its test `baseId` left the head (#605). The entries are
 * the ones that name `baseId` in the base or the head catalogue, so a pull
 * request that also accepts the regenerated catalogue, dropping the ID, still
 * finds them. Under each key, another test the head entry names must be one
 * `proves` returns. Undefined when an entry has none left, or none at head.
 */
export declare function stillProvenBy(capture: CaptureArtifact, baseId: string, proves: ProvenBy, key?: string): TestFact | undefined;
/**
 * The keys of the accepted entries, base first, that name `baseId` in the
 * base or the head catalogue (#605). Each is decided on its own (#678).
 */
export declare function acceptedKeys(capture: CaptureArtifact, baseId: string): string[];
/**
 * Policy's rule for a head test that keeps a behaviour proven now: it proves
 * statically and, when it needs results, they passed. A test still waiting
 * for results proves nothing yet, as the catalogue check rules (#605, #678).
 * `answer` "not-proven-yet" finds only a test still waiting, to name what
 * the record waits on. Retitled IDs follow capture.
 */
export declare function headSurvivors(capture: CaptureArtifact, outcomes: ResultOutcomes, answer?: ProofAnswer): ProvenBy;
/**
 * The one rule for a base test that left the head (#620, #678): the head
 * test that proves its behaviour now, under its ID or a retitle; through its
 * accepted entries when it has any (#605); otherwise one with the same test
 * body, actions and outcomes: an equal proof signature and an equal
 * `sourceHash`, which covers the body and local helpers but not the title.
 * Without a hash on both sides a look-alike vouches for nothing, and neither
 * does a shared title alone. Undefined when none does. A test that could not
 * prove at base keeps nothing proven.
 */
export declare function keptBy(capture: CaptureArtifact, base: TestFact, survives: ProvenBy): TestFact | undefined;
/** Whether a base test the head no longer holds took its proof with it. */
export declare function lostProof(capture: CaptureArtifact, base: TestFact, survives: ProvenBy): boolean;
export declare function removedBehaviourIds(assessment: AgentAssessment, capture: CaptureArtifact, survives: ProvenBy): Set<string>;
export declare function followRetitles(capture: CaptureArtifact): (id: string) => string;
export declare function reviewDeterministically(capture: CaptureArtifact, results?: TestResults): AgentAssessment;
export declare function withOwnRationales(reviews: IntentReview[], withResults: IntentReview[]): IntentReview[];
export declare function statementFromFact(fact: TestFact): string;
/**
 * Display only: the derived statement with the When said as the user's
 * actions, such as `the user fills the "Email" field and clicks the "Sign
 * in" button`. A title often restates the Then. It applies only while
 * `shown` is still the title-based derived statement, so accepted wording,
 * a declaration and a model's wording are never replaced. Keys, IDs,
 * report.json and the catalogue keep the title-based statement.
 */
export declare function actionStatement(fact: TestFact, shown: string): string | undefined;
export declare function catalogueMissing(capture: CaptureArtifact): boolean;
