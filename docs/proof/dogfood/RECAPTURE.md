# How states 1 to 11 and 14 were recaptured

Issue and pull request numbers such as #60 refer to BehaviorProof's private development history, not to this repository's issues, so they are plain text.

After the core grid landed (#97 to #100), the record a pull request gets
changed: the summary line, the quiet labels, and the one-line record. The
dogfood pull requests behind states 1 to 11 are closed, so instead of
re-posting on them, each record was recaptured from the pull request's exact
refs with the action code on `main` at d4615f5 (#100 merged). After #110
took the status out of the heading, counted support files apart in the
caution, and added the need-a-look count to the commit status, states 2 to 10
and 14 were recaptured again the same way with #110's code. States 1, 11, and
13 are one-line records, which have no heading and no count, so they did not
change. After #148 moved a new test that is skipped in code from **New behaviours
pinned** to **New behaviours not pinned**, state 7 was recaptured again the
same way. It is the only state with such a test, the `test.fixme` one, and
only its record and screenshot changed: the heading and the summary line's
first segment. Its `report.json` and status did not move. After #179
replaced the derived Then of a test with no readable outcome, state 3 was
recaptured again the same way. Only its record and screenshot changed: the
`chk_mute_v2` Then, the catalogue ID that wording proposes, and the digest.
Its status did not move. Nothing in the recapture checks out or runs pull-request code; it reads Git objects, as the
trusted workflow does.

The pull request refs it reads are in that private history, so a reader of the
public repository cannot repeat it. For each state:

```sh
git clone --mirror <development repository> repo.git
git -C repo.git fetch origin 'refs/pull/*/head:refs/pull/*/head'
gh pr view <N> --json body --jq .body > body.md
node bin/behaviorproof.mjs capture --cwd repo.git --base <base> --head <head> \
  --pr-body-file body.md --out capture.json
node bin/behaviorproof.mjs report --capture capture.json --out report \
  --agent none --enforcement <mode> --head-sha <head>
```

The saved Markdown is `report/report.md` passed through `paginateReport`
from `dist/github-report.js`, exactly as the action's upsert step posts it.
The screenshot is that Markdown rendered by `pnpm run record:render`. The
status is the action's status step ("Set BehaviorProof status" in
`action.yml`, unapproved) applied to `report/report.json`.

State 14 is #109's final head, `fb25c51`, against `d4615f5`, which was
`main` when #109 was opened. The comment the report workflow posted on #109
is the same apart from the heading.

Every other pull request below is one commit on `4ea15a3` (main at 0.3.0), so the
base is that commit and the head is the pull request's final head. The
blocking states' original runs compared against `a286c4b` (#65, which only
switched the workflow to blocking); capture diffs from the merge-base, so
the record is the same.

| #   | Pull request | Base      | Head      | Mode     | reviewRequired | hardFailure | Status (computed with #110)                                             | Status GitHub recorded on the original run                        |
| --- | ------------ | --------- | --------- | -------- | -------------- | ----------- | ----------------------------------------------------------------- | ----------------------------------------------------------------- |
| 01 | #57 | `4ea15a3` | `1995553` | advisory | false | false | success · Advisory: no behaviour changes found | success · Advisory: no behaviour changes found |
| 02 | #58 | `4ea15a3` | `5d82bc9` | advisory | true | false | success · Advisory: behaviour changes found | success · Advisory: behaviour changes found |
| 03 | #59 | `4ea15a3` | `0465d8c` | advisory | true | true | success · Advisory: behaviour findings need attention | success · Advisory: behaviour findings need attention |
| 04 | #60 | `4ea15a3` | `ffc298d` | advisory | true | true | success · Advisory: behaviour findings need attention · 4 need a look | success · Advisory: behaviour findings need attention |
| 05 | #61 | `4ea15a3` | `d93d11f` | advisory | true | true | success · Advisory: behaviour findings need attention | success · Advisory: behaviour findings need attention |
| 06 | #62 | `4ea15a3` | `2cdf98e` | advisory | true | true | success · Advisory: behaviour findings need attention | success · Advisory: behaviour findings need attention |
| 07 | #63 | `4ea15a3` | `e132c43` | advisory | true | true | success · Advisory: behaviour findings need attention · 1 needs a look | success · Advisory: behaviour findings need attention |
| 08 | #64 | `4ea15a3` | `8adf9d7` | advisory | true | true | success · Advisory: behaviour findings need attention | success · Advisory: behaviour findings need attention |
| 09 | #66 | `4ea15a3` | `679d3df` | blocking | true | false | failure · Behaviour changes need sign-off in the PR report · 1 needs a look | failure · Behaviour changes need sign-off in the PR report |
| 10 | #67 | `4ea15a3` | `06d5baa` | blocking | true | true | failure · Behaviour coverage is incomplete and cannot be approved · 1 needs a look | failure · Behaviour coverage is incomplete and cannot be approved |
| 11 | #68 | `4ea15a3` | `471be7e` | blocking | false | false | success · No behaviour changes require review | success · No behaviour changes require review |
| 14 | #109 | `d4615f5` | `fb25c51` | advisory | false | false | success · Advisory: 8 need a look | success · Advisory: no behaviour changes found |

The two status columns agree on every state and verdict. Where they differ,
the only difference is the summary line's need-a-look count that #110 puts
in the description: appended for states 4, 7, 9, and 10, and in place of
"no behaviour changes found" for state 14.

## How states 15 to 29 were made (synthetic)

States 15 to 29 come from no pull request. Step 3 of #84 has no adapter
that sets `needsResults` and nothing that emits results, so no live pull
request can produce them (#113 decision 8, #132). They are made by
[`test/results-states.ts`](../../../test/results-states.ts):

```sh
pnpm exec tsx test/results-states.ts --write
```

For each state it writes a synthetic capture artifact: `e2e/payment.spec.ts`
with "pays by card", an accepted catalogue entry, and, for the states that
add a scenario, "refunds a payment", declared and catalogued. Each captured
test carries `needsResults: true`, set by hand where an adapter would set it.
Beside it goes a synthetic results file for the head commit `5ca1ab1e…`,
stored uncompressed in a zip so its SHA-256 does not depend on the zlib build.
The script hands the real `report` command the input the action's lookup
step hands over: run 501 of the `Tests` workflow
(`.github/workflows/tests.yml`), its `test-results` artifact and the archive,
or, while the tests run, an in-progress run and no archive. The command runs
with `--enforcement blocking`, or `advisory` for state 29, and with exact refs
from a throwaway repository. Only state 28's head commit edits the workflow. Then the report
action's shipped gate, upsert and status scripts run against a fake GitHub
client, as in `test/github-e2e.test.ts`.

The saved Markdown is the comment the upsert step posted. The `.report.json`
file is the `report.json` the digest covers, and the `.status` file is the
status the status step set, unapproved. `27-results-unreadable.cases.md`
lists every unreadable case with its reason and status.
`test/results-goldens.test.ts` regenerates all of them and checks them byte
for byte. The screenshots are the saved Markdown rendered by
`pnpm run record:render`, with the title "Synthetic · …" and the saved status.

#146 regenerated the records of states 16, 20, 22, 24, 25 and 27 and their
screenshots, and added state 29. A new scenario whose results took no proof
moved from **New behaviours pinned** to **New behaviours not pinned**, and the
summary line counts it as `1 new behaviour not pinned`. Their `report.json`
files, digests and statuses did not move, because the digest covers
`report.json` and the change is in the record's wording only.
