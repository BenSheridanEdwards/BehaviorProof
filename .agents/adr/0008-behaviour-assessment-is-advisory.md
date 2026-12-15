---
status: accepted
---
<!-- behaviorproof-local -->

# The behaviour assessment is a confidence score, never a status

JEV is the internal name for the behaviour assessment; the record calls it "behaviour assessment". It asks one question of each entry: does the behaviour still match the test, given the code now in the branch? It answers yes, no, or not sure, with a confidence score from 0 to 100% and short reasons. "Not sure" also carries a score and says what JEV could not see. The record shows the answer as one line under the entry, after the proof, marked "Assessment, not proof", and names the AI that gave it. JEV also checks the PR description against the code.

JEV is off by default. A team switches it on once and chooses its AI with its own key, and setup says in plain words what gets sent. When JEV needs more of the code, BehaviorProof gives it the blast radius from GitNexus. A text search fills in where the graph cannot follow a link, such as a topic name in a string. An empty blast radius means "not sure", never "yes".

Nothing JEV says sets a status, completes a mapping, or rewrites accepted wording. A "no" is a loud warning, and a person decides. This applies ADR 0002 to the new assessment. "Not sure" is a coverage gap, not a soft yes.

Considered: letting a confident "no" block in blocking mode, rejected because a gate that a model can flip is a gate nobody can trust (ADR 0002).
