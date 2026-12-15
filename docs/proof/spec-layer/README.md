# The spec layer, run locally

**This is a local run, not a posted comment,** and it carries no commit
status for that reason. It was rerun with the action code from #101, so it
shows the summary line and the production code the commit changed, none of
which reaches a behaviour the fixture suite proves.

A pull request cannot show its own change to the report. The privileged
report workflow checks out the **default branch's** action code and runs it
against the pull request's base and head refs, because it must never execute
pull-request code (see
[`.agents/adr/0001-read-token-capture-write-token-report.md`](../../../.agents/adr/0001-read-token-capture-write-token-report.md)).
So the record posted on the pull request that adds the spec layer is produced
by code that has no spec layer. The first real record showing this section is
the one posted on the next pull request after it merges, and that one joins
the gallery as a numbered state.

`record.md` is the output of `behaviorproof report` run against this
repository at the commit named in the header, and `record.png` is that
Markdown rendered by `pnpm run record:render`. Nothing is mocked: the spec is
[`.behaviorproof/specs/live-sessions.md`](../../../.behaviorproof/specs/live-sessions.md),
the proof is the fixture suite, and the six proven behaviours are silent by
design.

![A BehaviorProof record with its fourth section: two behaviours stated but not proven, two proven but not stated, and 75% spec coverage in the collapsed details](record.png)
