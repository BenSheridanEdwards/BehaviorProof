<!-- behaviorproof-local -->

# A PR body that passes review

The template is `.github/PULL_REQUEST_TEMPLATE.md`. This body fills it for a
change to the fixture app. Behaviour changes are declared as Given/When/Then,
so the record marks them **declared in PR** and no caution block appears.

---

## Why

Guests who open a session link see a hidden Join button and nothing else. They
do not know why they cannot join. A short notice tells them, and the guest test
now proves it.

## What changed

`fixture/server.mjs` renders "You are viewing as a guest" on the guest view.
`fixture/e2e/sessions.spec.ts` asserts the notice in the existing guest test,
so the test now proves three outcomes under the same title. The catalogue entry
`guest-join-hidden` gains the third outcome.

## Reviewer view

Not needed: the change is one rendered line and one added assertion, and the
diff shows both.

## Proof

- Tests: the guest test in `fixture/e2e/sessions.spec.ts` failed on the notice
  assertion before the server change and passes after it.
- Proof Law: falsified if the guest test passes without the notice on the page.
- Screenshots:

![The guest view shows the Join button hidden, the sign-in prompt, and the new guest notice](https://github.com/BenSheridanEdwards/BehaviorProof/blob/feat/guest-notice/docs/proof/guest-notice.png?raw=1)

## Behaviour changes

- Given the visitor is a guest, when the visitor opens a session, then a guest notice is shown.

## Not asked for

- None.

## Review guide

- Start here: the new assertion in `fixture/e2e/sessions.spec.ts`, then the
  line in `fixture/server.mjs` that makes it pass.

## Verification summary

| Command                    | Result |
| -------------------------- | ------ |
| `pnpm run check`           | pass   |
| `pnpm run fixture:test`    | pass   |
| `pnpm run inventory:check` | pass   |
| `pnpm run demo:check`      | pass   |
| `pnpm run dist:check`      | pass   |

No checks skipped.
