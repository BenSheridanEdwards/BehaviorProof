<!-- behaviorproof-kit -->

# Domain docs

How agents consume this repository's domain documentation.

## Before exploring, read

- `.agents/CONTEXT.md`: the glossary. One context for the whole repository.
- `.agents/adr/`: decision records. Read the ones that touch the area you are about to change.

## Use the glossary's words

When your output names a domain concept, in an issue title, a test name, a type, or a section heading, use the term as `.agents/CONTEXT.md` defines it. Do not drift to a word the glossary lists under _Avoid_.

If the concept you need is not in the glossary, that is a signal. Either you are inventing language the project does not use, or there is a real gap. Note it for `/domain-modeling`.

## Flag ADR conflicts

If your output contradicts an ADR, say so instead of overriding it silently:

> Contradicts ADR-0002 (model output is never policy), but worth reopening because...

## Layout

Single context. `.agents/CONTEXT.md` and `.agents/adr/` are the only locations, not at the repository root, so that every agent-facing file has one home.
