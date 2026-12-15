import { canonical, statement } from "./english.js";
import type { CatalogueEntry, CapturedRef } from "./types.js";

export function catalogueChange(
  base: CatalogueEntry[] = [],
  head: CatalogueEntry[] = [],
) {
  const before = new Map(base.map((entry) => [entry.key, entry]));
  const after = new Map(head.map((entry) => [entry.key, entry]));

  return {
    added: head.flatMap((entry) => (!before.has(entry.key) ? [entry.key] : [])),
    changed: head.flatMap((entry) => {
      const old = before.get(entry.key);

      return old !== undefined &&
        (old.feature !== entry.feature ||
          old.given !== entry.given ||
          old.when !== entry.when ||
          JSON.stringify(old.then) !== JSON.stringify(entry.then))
        ? [entry.key]
        : [];
    }),
    removed: base.flatMap((entry) =>
      !after.has(entry.key) ? [entry.key] : [],
    ),
  };
}

export function catalogueEvidence(
  base: Pick<CapturedRef, "catalogue">,
  head: Pick<CapturedRef, "catalogue" | "tests">,
  changedPaths: ReadonlySet<string>,
) {
  const before = new Map(base.catalogue?.map((entry) => [entry.key, entry]));
  const testPaths = new Map(head.tests.map(({ id, path }) => [id, path]));

  const wording = ({ given, when, then }: CatalogueEntry) =>
    canonical(statement(given, when, then));

  const oldWordings = new Set(base.catalogue?.map(wording));
  const delta = catalogueChange(base.catalogue, head.catalogue);
  const newKeys: string[] = [];
  let changed = Boolean(delta.changed.length || delta.removed.length);

  for (const entry of head.catalogue ?? []) {
    const old = before.get(entry.key);
    const links = entry.testIds.filter((id) => !old?.testIds.includes(id));

    const touchesChangedTest = links.some((id) => {
      const path = testPaths.get(id);

      return path !== undefined && changedPaths.has(path);
    });

    if (!old && touchesChangedTest && !oldWordings.has(wording(entry)))
      newKeys.push(entry.key);

    changed ||=
      (!old && !links.length) ||
      touchesChangedTest ||
      links.some((id) => !testPaths.has(id)) ||
      Boolean(old?.testIds.some((id) => !entry.testIds.includes(id)));
  }

  return { changed, newKeys };
}
