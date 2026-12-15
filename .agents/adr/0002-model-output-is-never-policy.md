<!-- behaviorproof-local -->

# Model output is never policy

A model may refine the English of a behaviour and classify a modified test's intent. It may never set a score, make a check green or red, or add a behaviour that the catalogue and the captured facts do not support. Every model claim is reconciled in code against committed catalogue entries, real test IDs, explicit PR declarations, and every changed E2E path before status is calculated. The default reviewer is fully deterministic and the model is opt-in with `agent: required`. We chose this because a CI gate that a model can flip is a gate nobody can trust, and because model drift must not turn an accepted behaviour red. The cost is that derived wording reads mechanically when no accepted wording exists. The North Star accepts that: a stilted true sentence beats a fluent guess. The same rule will govern the assessment runner: advisory, cited, never a status.
