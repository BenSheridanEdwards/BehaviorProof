import { parseCatalogue } from "../src/artifact.js";

export function fixtureCatalogue(raw: string) {
  return parseCatalogue(JSON.parse(raw)).filter(
    ({ testIds }) =>
      testIds.length > 0 &&
      testIds.every((id) => id.startsWith("fixture/e2e/")),
  );
}
