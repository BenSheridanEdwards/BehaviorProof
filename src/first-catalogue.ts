import { parseCaptureArtifact } from "./artifact.js";
import { reviewDeterministically } from "./deterministic-reviewer.js";
import { createBehaviourReport } from "./policy.js";
import { proposedCatalogue } from "./proposed-catalogue.js";
import type { CatalogueEntry, SuiteRef } from "./types.js";

export function firstCatalogue(suite: SuiteRef): CatalogueEntry[] {
  const head = { ...suite };
  delete head.unconfiguredImports;

  const capture = parseCaptureArtifact({
    schemaVersion: 1,
    base: { ref: "(none)", tests: [] },
    head,
    testChanges: head.tests.map((test) => ({
      path: test.path,
      status: "added",
      testId: test.id,
      title: test.title,
    })),
    prBody: "",
    diffs: [],
  });

  return proposedCatalogue(
    createBehaviourReport(capture, reviewDeterministically(capture)),
    capture,
  );
}
