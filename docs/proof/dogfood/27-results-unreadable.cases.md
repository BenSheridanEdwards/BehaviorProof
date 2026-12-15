# Every unreadable case gives no results

Each case runs through the real `report` command on the pull request of
state 16, which adds a scenario. Wherever a case has a results file, every
row in it passed. Each gives no results with its reason in `report.json`,
and its record is state 16's apart from the digest. None is proof.

| # | Case | Reason in `report.json` | Status |
| --- | --- | --- | --- |
| 1 | no pull_request run | `no pull_request run of the test workflow` | pending · Waiting for test results for this commit |
| 2 | a fork's own run | `no pull_request run of the test workflow in this repository` | pending · Waiting for test results for this commit |
| 3 | a run for another commit | `no run of the test workflow for the head commit` | pending · Waiting for test results for this commit |
| 4 | the run is still in progress | `no completed run of the test workflow for the head commit` | pending · Waiting for test results for this commit |
| 5 | no results artifact | `the run has no results artifact` | pending · Waiting for test results for this commit |
| 6 | the artifact is from an earlier attempt | `the results artifact is from another attempt of the run` | pending · Waiting for test results for this commit |
| 7 | the artifact has expired | `the results artifact has expired` | pending · Waiting for test results for this commit |
| 8 | declared over the cap | `the results artifact declares 10,485,761 bytes, more than the 10,485,760-byte cap` | pending · Waiting for test results for this commit |
| 9 | downloaded over the cap | `the downloaded artifact has 10,485,761 bytes, more than the 10,485,760-byte cap` | pending · Waiting for test results for this commit |
| 10 | not a zip | `the artifact is not a readable zip archive` | pending · Waiting for test results for this commit |
| 11 | two entries | `the archive holds 2 entries, not exactly one` | pending · Waiting for test results for this commit |
| 12 | a path that escapes | `the archive entry's path escapes the archive` | pending · Waiting for test results for this commit |
| 13 | a link | `the archive entry is a link` | pending · Waiting for test results for this commit |
| 14 | a directory | `the archive entry is not a regular file` | pending · Waiting for test results for this commit |
| 15 | not a .json file | `the archive entry is not a .json file` | pending · Waiting for test results for this commit |
| 16 | encrypted | `the archive entry is encrypted or uses an unsupported compression method` | pending · Waiting for test results for this commit |
| 17 | the entry declares over the cap | `the archive entry declares 10,485,761 bytes, more than the 10,485,760-byte cap` | pending · Waiting for test results for this commit |
| 18 | the headers disagree | `the archive entry's local and central headers disagree` | pending · Waiting for test results for this commit |
| 19 | a zip bomb | `the archive entry unpacks to more than the 10,485,760-byte cap` | pending · Waiting for test results for this commit |
| 20 | the size is a lie | `the archive entry declares 296 bytes but unpacks to 291` | pending · Waiting for test results for this commit |
| 21 | a bad CRC-32 | `the archive entry fails its CRC-32 check` | pending · Waiting for test results for this commit |
| 22 | not JSON | `the results are not valid UTF-8 JSON` | pending · Waiting for test results for this commit |
| 23 | an extra field | `the results fail the schema at the top level: unrecognized_keys` | pending · Waiting for test results for this commit |
| 24 | results for another commit | `the results are for another commit` | pending · Waiting for test results for this commit |
