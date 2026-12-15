---
status: accepted
---
<!-- behaviorproof-local -->

# Record sections appear only when their input exists

The North Star fixed the record at three sections. Two planned inputs each add one: a spec adds **Behaviours stated but not proven** as a fourth top-level section after the three, and an assessment runner adds **Assessment** as a fifth, visually separate from the proof sections and labelled as advisory. Each section is present only when its input is configured. A repository with no spec and no runner sees the record exactly as it is today, byte for byte. This is the same rule the product already follows for `enforcement` and `agent`: escalation is opt-in and absence is the default.

We chose top-level sections over a collapsed block because both additions are honesty statements, not machinery, and the North Star says the reader must see them where they read. We chose separate sections over interleaving because a reader must never mistake an assessment for proof. The cost is a longer record for repositories that opt in, which they chose. Changing the record's shape is hard to reverse because merged records form an archive, so this decision is written down before either section is built.

Amended (behaviour assessment): the behaviour assessment (ADR 0008) does not get a fifth section of its own. It appears as one fenced line under each entry, after the proof, marked "Assessment, not proof". The fence and the label keep a reader from mistaking it for proof, which was the reason for a separate section. Its check of the PR description against the code stays a section of its own.

Amended (record shape): the record changes for every repository, with or without a spec, so the "byte for byte" promise above no longer holds. The record adds three things. Each one is adapter-neutral, and none of them sets a status.

- **Code changed under these behaviours** is a new top-level section, after **Behaviour intent changes** and before **Behaviours no longer pinned**. It lists each accepted behaviour whose production code changed while its test did not, and its last line names changed production code that reaches no known behaviour.
- **The summary line** opens every full record. Its segments and mode tails are a closed set in a fixed order, written in `.agents/ARCHITECTURE.md`.
- **The one-line record** replaces the whole visible record when a pull request has no behavioural content. It has two cases, and these are the exact strings (see the 2026-10-30 amendment below): `No production code or E2E changes.` and `Production code changed; no E2E proof changed.` The hidden markers stay. There is no heading, no details block, and no checkbox.

The one-line record wins over the spec sections. This is a locked default that a later decision may change. In a repository with a spec, **Behaviours stated but not proven** and **Behaviours proven but not stated** render only when the pull request has behavioural content or changes a file under `.behaviorproof/specs/`. Before, they rendered on every pull request. The rule for "sections appear only when their input exists" is otherwise unchanged. The headings already in the record keep their names, and the frozen strings, including **Approve catalogue changes**, do not change.

Amended (ADR 0011): coverage evidence can turn the one-line record into a full one.
When the report reads coverage evidence that names a test that runs a changed line, a changed line no
test runs, a line run only in setup, or a setup line observed in an incomplete recording, the pull
request has behavioural content and the full record renders. Coverage adds no section and no summary
segment; its lines sit under **Code changed under these behaviours**. Coverage never turns a full
record into a one-line record. Coverage that is missing, refused, or unavailable for every changed
line leaves the record's shape (one-line or full) as it would be without coverage; in a full record
it adds the **Coverage evidence** details line, and readable coverage labels reach links as fallback.
`report.json` never changes (ADR 0003), so the record's shape can differ from what `report.json` alone
would give.

Amended (one-line record names files), 2026-10-30: the production-code-only
record keeps `Production code changed; no E2E proof changed.` unchanged and
appends the changed production files on the same line, ending with a full stop.
It uses the full record's backtick formatting and ten-file cap, including
“and N more” with the rest in `report.json`. The no-changes line stays
byte-identical. Older records without file lists still count as one-line records.

Amended (comment-only production changes), 2026-11-03, #377: the one-line
record has a third sentence:
`Only comments or whitespace changed in production code; no E2E proof changed.`
It replaces the production-code sentence only when every changed production
path has `commentOnly: true` in capture, followed by the same file list.
Both sentences count as one-line records with or without that list.

Capture compares only modified `.ts`, `.mts`, `.cts`, `.js`, `.mjs` and `.cjs`
files. It reads both blobs within the existing bounds, parses each with
TypeScript and the matching script kind, and compares their printed text
with comments removed. Either parse diagnostic, an unreadable blob, or any
uncertainty keeps the existing production-code wording. Added, deleted,
renamed, TSX, JSX and other language files are not comment-only.
A file with a comment that bundlers or the JSX transform read (`@jsx`,
webpack or Vite import hints, `__PURE__`, `__NO_SIDE_EFFECTS__`,
`sourceMappingURL`, `/// <reference>`) is never comment-only, and neither is
a change to the file mode alone. The claim is about the parsed program: a
comment read at run time through `Function.prototype.toString` is out of
scope.
The optional flag is for display only. It never enters `report.json` or its
approval digest, and changes no gate or full-record rule.

Amended (local demo audit), 2026-11-05: modified Swift files also use the
comment-only path. Capture compares the Swift scanner's token text, preserving
raw and multiline strings and removing nested comments and whitespace.
A full record names all-comment production edits too. An absent reach map now
reads as unknown reach, never as proof that a file reaches no behaviour.
ADR 0018 defines the separate removed-literal findings and their review rule.

Swift comparison preserves operator boundaries and reads nested string
interpolation as part of its string. Regex literals remain unread, so they
never justify the comment-only sentence.

Amended (record opening, names and short record), 2026-12-06: Ben approved
five North Star changes himself on 6 December 2026. The record opens with an
answer sentence and the declared behaviours with E2E proof; the fixed-order
counts move to the folded details. **New behaviours pinned** becomes **New
behaviours proven by E2E**, E2E support files become **Test helpers**, and
percent test scores (behaviour orientation, test readability and mapping
completeness) leave the comment. A pull request with nothing behavioural in
it keeps its one line and may add one more naming what else changed by kind,
saying whether its "Behaviour change: none" agrees. Where the evidence (a
reach map, coverage, or a test that imports the file) cannot tell which tests
cover changed app code, the record says "BehaviorProof can't yet link app
code to the tests that cover it in this repository" with one setup link; in a
short record the second line still names what else changed, says whether
the declaration agrees as far as the evidence shows, and carries that
sentence and link. The Cucumber results adapter is
described as shipped. These are display changes: approval, missing-proof and
catalogue rules, commit statuses and `report.json` keep their meaning.
