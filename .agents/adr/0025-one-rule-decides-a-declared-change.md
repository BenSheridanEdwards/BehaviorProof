---
status: accepted
date: 2026-12-10
---
<!-- behaviorproof-local -->

# One rule decides whether a test change is declared

## Context

The record shows whether a pull request declares each changed test in two
places: the badge on the test's entry, and the caution and status the gate
sets. After #696 they used two rules. The badge asked whether the PR body has
a declaration that matches the test and that no other changed test
outmatches. The gate asked only whether any declaration's words matched the
test, at 55% or more. So in the two-test case (the card and PayPal tests both
change, and the body declares only the PayPal change), the card test read
**undeclared**, but the caution did not name it and blocking mode passed.
The badge said one thing and the check did another.

## Decision

One function decides, and both the gate's undeclared check and the badge
read it. A changed or new test's change is declared when the deterministic
review's word match finds a declaration for it, and also one of these holds:

- the gate's own one-to-one match gave the test that declaration. A
  catalogue entry that links tests to the declaration's exact wording counts
  here, because the gate gives that declaration every linked test;
- the declaration's words match the test (55% or more of them), and no
  other changed test outmatches it. Another changed test outmatches it only
  when it says every one of the declaration's words this test says, and
  more, and one of those more words is in what the sentence says the user
  does or sees: its When or its Then. Then the declaration is about that
  other test. A word that only the sentence's Given has never decides.
  Where the other test says its extra word does not matter: its suite
  (describe) names, its title, a URL it opens, a step or a text it asserts
  all count the same. A
  declaration with no readable When or Then outmatches nothing.

Untouched tests never compete. A deleted test and a test helper keep the
word match, as before. A model's intent review moves neither the badge nor
the gate (ADR 0002).

When a case cannot be decided both ways at once, a change the description
plainly declares should never read undeclared or fail the check. A false
"declared" is the safer mistake. This is the aim. The rule does not reach
it in one family of cases yet: see the second known limit below.

## Consequences

- An undeclared change the badge shows is now named in the caution, is a
  hard failure in blocking mode and needs sign-off in advisory mode, like
  any other undeclared change. It has no gap of its own, as before. When
  the hard failure fires, blocking mode no longer offers the "Approve
  catalogue changes" box.
- When the card and PayPal tests both change and the description declares
  only "pays by paypal … PayPal payment received", the card change reads
  undeclared: the PayPal test says "paypal", which is in the sentence's
  When and Then.
- One sentence that covers several changed or new tests still declares each
  of them ("pays by card or by paypal", "pays"). So does a sentence two
  changed twins both say, when one twin also says a word only the Given
  has, such as "checkout".
- Known limit: when only the card test changes and the untouched PayPal test
  already says every word of the PayPal sentence, the card change reads
  declared. Word sets cannot tell "paypal against card" from "checkout
  against nothing", and an untouched test that outmatched a changed one
  would make plainly declared changes fail. The same holds when the untouched
  PayPal test still says "Payment complete".
- Known limit, against the aim above (#707): when two changed tests match
  a declared sentence, and the second says every declaration word the
  first says and one more that is in the sentence's When or Then, the
  first test reads undeclared, though the description plainly declares its
  change. The caution names it, and blocking mode says "cannot be approved
  until repaired". In each case below, the card test "a guest pays by card
  and sees the payment confirmed" opens `/`, and its expected text changes
  from "Payment complete" to "Payment received". The card test then reads
  undeclared and the second test reads declared.

  | Where the extra word is | Second changed test | Declared sentence |
  | --- | --- | --- |
  | "checkout", in a URL | the same card test in `e2e/mobile/checkout.spec.ts`, opening `/checkout` | `Given a guest has items in the basket, when the guest pays by card at checkout, then they see "Payment received".` |
  | "checkout", in a title | "on mobile, a guest at checkout pays by card and sees the payment confirmed" | the same sentence |
  | "receipt" and "sent", in asserted text | "on mobile, a guest pays by card and sees the payment confirmed", which also asserts "Receipt sent" | `Given the guest is at checkout, when the guest pays by card, then they see "Payment received" and "Receipt sent".` |

  One more sentence in the description that the card test matches repairs
  it, such as the same sentence without "at checkout" or without
  "Receipt sent". The sets the rule compares, the declaration words each
  test says, cannot tell these cases from the card and PayPal case. In
  all of them the second test says every declaration word the card test
  says, and more, and the more is in the When or Then: "checkout" in the
  first two rows, "receipt" and "sent" in the third, "paypal" in the card
  and PayPal case. Each test's full set of words could tell them apart. In
  the card and PayPal case each test has a word the other lacks ("card"
  against "paypal"); in the three cases here every word of the card test
  is also in the second test. A fix must keep the card test undeclared in
  the card and PayPal case.
- The intent review's `prMatches` stays in `report.json` as evidence. No
  decision reads it on its own.
