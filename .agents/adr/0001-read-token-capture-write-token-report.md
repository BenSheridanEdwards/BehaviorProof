<!-- behaviorproof-local -->

# Read-token capture, write-token report

A pull request from a fork must never hold the model key or the power to post a status, yet the record must be posted on every PR. So the work is split into two workflows. The `pull_request` workflow checks out PR code with `contents: read` and no secrets, and only proves that static capture succeeds. A `workflow_run` workflow on the default branch holds the model key and the write token, fetches the exact base and head refs into a bare repository, recaptures from those refs, and posts the comment and the status. It never checks out or runs PR code. The cost is one more workflow file and a bare-repo fetch. The alternative, one privileged workflow that checks out PR code, would let any PR exfiltrate the key or forge a green status.
