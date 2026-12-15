# Approval binding

- **Decisions:** [ADR 0003](../../.agents/adr/0003-approval-bound-to-sha-and-digest.md), [ADR 0009](../../.agents/adr/0009-one-approval-two-triggers.md), [ADR 0010](../../.agents/adr/0010-named-approvers-and-no-self-approval.md)

## Intent

In blocking mode, an approval records sign-off on the behaviour changes shown
in the pull request's record. It says who accepted the commit and report they
reviewed. A hard failure needs repair before anyone can approve it.

A changed commit or report reopens approval. Re-running the report with the
same head commit and report digest keeps the approval.

## Behaviours

- **An approval binds to the exact head commit and report digest.**
  - Proved by [approval is bound to the exact report digest, not only the commit SHA](../../test/workflow.test.ts)
  - Proved by [mocked GitHub: a declared widened contract posts one record, needs sign-off in blocking mode, and approval binds to the exact SHA and digest](../../test/github-e2e.test.ts)

- **Only someone with repository write access can approve.**
  - Proved by [approval requires write access, the exact SHA, and refuses hard failures](../../test/workflow.test.ts)
  - Proved by [mocked GitHub: a declared widened contract posts one record, needs sign-off in blocking mode, and approval binds to the exact SHA and digest](../../test/github-e2e.test.ts)

- **A hard failure cannot be approved.**
  - Proved by [mocked GitHub: an undeclared narrowed contract is a hard failure that nobody can approve](../../test/github-e2e.test.ts)

- **A changed head or report reopens approval; a re-run with the same head and digest keeps it.**
  - Proved by [mocked GitHub: a declared widened contract posts one record, needs sign-off in blocking mode, and approval binds to the exact SHA and digest](../../test/github-e2e.test.ts)
  - Proved by [mocked GitHub: an approval survives any number of report re-runs at the same head and digest](../../test/github-e2e.test.ts)
  - Proved by [mocked GitHub: an approval a re-run restated still reopens when the report changes, and does not come back](../../test/github-e2e.test.ts)
  - Proved by [approval integrity: a head that moves between verify and record writes no status](../../test/github-e2e.test.ts)

- **A record waiting for test results cannot be approved, and its approval does not carry over when results arrive.**
  - Proved by [approval refuses a waiting record, and the report action reports waiting as its own pending output (#128)](../../test/workflow.test.ts)
  - Proved by [results lookup: when results arrive the digest changes, so an approval of the waiting record does not carry over](../../test/github-e2e.test.ts)

- **Approval requires the report run's own artifact; a tampered digest marker or a human-created status approves nothing.**
  - Proved by [the approve workflow trusts a record only through its report run's artifact, found via the commit status](../../test/workflow.test.ts)
  - Proved by [approval integrity: a tampered digest marker does not approve](../../test/github-e2e.test.ts)
  - Proved by [approval integrity: the gate refuses a human-created approval even with the exact report digest](../../test/github-e2e.test.ts)

- **The pull request author cannot approve their own record, whatever the case of their login.**
  - Proved by [approval integrity: the pull request author cannot approve or untick their own record](../../test/github-e2e.test.ts)
  - Proved by [approval integrity: a sender whose login differs from the pull request author only in case is refused](../../test/github-e2e.test.ts)

- **In blocking mode, a passed new Cucumber scenario still needs approval before the gate is green.**
  - Proved by [passed: proof on an untouched accepted entry changes nothing; on a new scenario it carries the source sentence once and still needs approval, never green](../../test/results-goldens.test.ts)

## Not proved yet

ADR 0010's named approver list has no decided storage or workflow check. The
workflow still requires a human sender. It does not detect other commit
authors or an agent acting for the pull request author under another login.

The Cucumber proof checks the record, gate and approval status. It does not
exercise the approve workflow end to end for a new scenario, so ADR 0009's
shared checkbox path is not proved here.
