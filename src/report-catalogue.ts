import type { BehaviourReport } from "./types.js";

export function renderCatalogueChange(
  change: BehaviourReport["catalogueChange"],
): string {
  if (!change) return "";

  const parts = [
    change.added.length ? `${change.added.length} added` : "",
    change.changed.length ? `${change.changed.length} wording changed` : "",
    change.removed.length ? `${change.removed.length} removed` : "",
  ].filter(Boolean);

  return parts.length
    ? `\n**Accepted behaviours:** ${parts.join(" · ")}\n`
    : "";
}
