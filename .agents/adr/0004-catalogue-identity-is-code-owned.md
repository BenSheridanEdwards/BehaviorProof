<!-- behaviorproof-local -->

# Catalogue identity is code-owned

A behaviour's identity is its committed catalogue entry: a key, accepted wording, and the test IDs that prove it. Assessed behaviours are matched to entries by test ID, not by wording, and adopt the committed key and wording when they match. Each entry's proof is verified deterministically from captured facts. Accepted behaviours the model omits are synthesised from the catalogue, so a model cannot make one disappear. New or changed wording enters the catalogue only through `behaviorproof accept`, which a human runs and commits. We chose this over letting the reviewer name behaviours because names drifted between runs and a drifting name broke the archive's value as a changelog. The cost is one committed JSON file per repository and an accept step when behaviour changes. That cost is the product: intention changes by pull request.
