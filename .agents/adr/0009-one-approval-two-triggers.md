---
status: accepted
---
<!-- behaviorproof-local -->

# One approval, two triggers

A new Cucumber scenario needs its wording accepted, as a changed browser test does. Both use the same approval: the checkbox in the record, bound to the exact commit SHA and the exact report digest (ADR 0003). Accepting a scenario's wording copies the scenario text, as written, into the catalogue. A new push or a changed report reopens the approval. There is no second approval store.

Considered: a separate approval for scenarios, rejected because two approval systems can disagree about one behaviour, and the commit-and-report binding already covers what the approver saw.
