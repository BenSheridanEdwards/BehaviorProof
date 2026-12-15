---
status: accepted
---
<!-- behaviorproof-local -->

# Named agents may approve; nobody approves their own pull request

This amends ADR 0003, which requires a human sender. Any human or agent with write access can approve if they are on the team's named approver list. For this repository, the list is the maintainer plus the named verifier agents. A reviewing agent can read the changed files and the evidence, flag risk, and recommend whether to tick the box. The binding to the exact commit SHA and the exact report digest does not change.

Standing rule: nobody approves their own pull request. That covers the author, the agent that wrote it, and any agent acting for the author.

Where the list lives, and how the approve workflow checks it, is decided when that workflow changes. Until then, the workflow keeps ADR 0003's human-sender rule.

Amendment: the approve workflow now refuses the pull request author (the `user` GitHub records on the pull request). It compares the sender's login without regard to case, with no allow-list or bypass in code. Other commit authors, and agents acting for the author under another login, are not detected yet. It still keeps ADR 0003's human-sender rule, because the named approver list is not decided yet.

Considered: keeping approval human-only, rejected because it leaves a named verifier agent unable to sign off. The rule that stops a pull request approving itself is the self-approval rule, not the human-only rule.
