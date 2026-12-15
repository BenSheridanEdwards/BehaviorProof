---
status: accepted
---
<!-- behaviorproof-local -->

# The spec layer lives beside the catalogue and shares its entry shape

Teams want to compare what the product is meant to do with what the tests prove. The catalogue cannot carry that, because it holds proven behaviours only and the blocking gate reasons about it. So stated intent gets its own layer: one markdown file per feature under `.behaviorproof/specs/`, with a short narrative and a list of Given/When/Then entries that each carry a key. The entries parse to the same shape as catalogue entries, so "proven" is a join on key, "unproven" is a spec entry with no catalogue match, and "unstated" is a catalogue entry no spec asked for. The comparison is deterministic. The English matcher may propose a key for a team that has none. A fourth number, spec coverage, is reported and never blended into the three existing scores. No spec file means no change to the record.

Considered: (a) treating the catalogue as the spec, rejected because the gap between intent and proof is the thing worth reporting; (b) adding unproven entries to the catalogue with a status field, rejected because it turns a code-owned proof file into a wish list and because a human-facing PRD needs narrative the catalogue cannot hold; (c) matching free prose by wording, kept only as the fallback for proposing keys. Specs live under `.behaviorproof/` and not `.agents/` because the tool reads them as product input.
