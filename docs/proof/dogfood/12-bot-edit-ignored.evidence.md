# Evidence: a checkbox ticked by a non-human identity is refused

The session that produced these records writes to GitHub as a GitHub App
(`claude[bot]`, type `Bot`). It ticked **Approve behaviour-map changes** on the
blocking-mode record of #66
by editing the comment through the API.

Numbers such as #66 refer to BehaviorProof's private development history, so they
are plain text here. The saved comment beside this file is exact except that its
link to the run's artifacts is plain text for the same reason.

| Fact | Value |
| --- | --- |
| Comment edited | #66 comment 5541642577, now showing `- [x] **Approve behaviour-map changes**` |
| Workflow fired | BehaviorProof approve, run 33882243634 |
| Triggering actor | `claude[bot]` (Bot) |
| Conclusion | **skipped** by the `sender.type == 'User'` condition |
| Commit status after the tick | `failure · Behaviour changes need sign-off in the PR report`, unchanged since the report ran |
| Approval annotation on the comment | none |

The gate fails closed for non-human editors. A person with repository write
access ticking the same box is the only route to the green
`Approved by @user · report:<digest>` status.
