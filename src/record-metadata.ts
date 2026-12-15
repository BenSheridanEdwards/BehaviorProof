import type { CaptureArtifact, TestChange } from "./types.js";
import { catalogueChange } from "./catalogue-change.js";
import { declaresNoBehaviourChange } from "./pr-body.js";
import { unreadEvidence } from "./unread-evidence.js";

// A catalogue capture could not read, at either ref, shows no change
// against it.
function catalogueChangeField(capture: CaptureArtifact) {
  const unread = unreadEvidence(capture);

  if (unread.headCatalogue || unread.baseCatalogue) return {};

  const change = catalogueChange(
    capture.base.catalogue,
    capture.head.catalogue,
  );

  return change.added.length || change.changed.length || change.removed.length
    ? { catalogueChange: change }
    : {};
}

export function changedFileFields(capture: CaptureArtifact) {
  return {
    ...(capture.changedFileCount === undefined
      ? {}
      : { changedFileCount: capture.changedFileCount }),
    ...(capture.ignoredFileCount
      ? { ignoredFileCount: capture.ignoredFileCount }
      : {}),
    ...(capture.e2eFileChanges
      ? { e2eFileChanges: capture.e2eFileChanges }
      : {}),
    ...(capture.fileGroups?.length ? { fileGroups: capture.fileGroups } : {}),
    ...(capture.changedFileCount !== undefined &&
    declaresNoBehaviourChange(capture.prBody)
      ? { prDeclaration: { kind: "none" as const } }
      : {}),
    ...catalogueChangeField(capture),
    ...(capture.specChanges?.length
      ? { specChanges: capture.specChanges }
      : {}),
    ...(capture.githubChanges?.length
      ? { githubChanges: capture.githubChanges }
      : {}),
  };
}

// The record names an undeclared test change against a PR description that
// says no behaviour changes. A support file is declared under "E2E support
// changes" instead, so it alone never sets the field.
export function noBehaviourChangeField(
  undeclaredChanges: TestChange[],
  prBody: string,
): { noBehaviourChangeDeclared?: true } {
  return undeclaredChanges.some(
    (change) => !change.testId?.startsWith("file:"),
  ) && declaresNoBehaviourChange(prBody)
    ? { noBehaviourChangeDeclared: true }
    : {};
}
