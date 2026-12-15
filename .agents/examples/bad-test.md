<!-- behaviorproof-local -->

# A bad E2E test

It passes. It proves nothing a person can say.

```ts
test("test1", async ({ page }) => {
  await page.goto("/sessions");
  await page.waitForTimeout(500);
  await page.locator("#sessions > li:nth-child(2) button").click();
  expect(await page.locator(".banner").count()).toBe(1);
});
```

What the record says about it:

| Principle | Deduction | Why                                                    |
| --------- | --------: | ------------------------------------------------------ |
| P1        |       −25 | The title is not prose about the user.                 |
| P5        |       −15 | Only structural selectors, no semantic locator.        |
| P6        |       −15 | Waits for time instead of a visible state.             |
| P7        |       −30 | No asserted outcome can be described in plain English. |

Readability 15. Flagged inline in the PR record under **Needs attention**
with its top reason.

The derived wording shows the problem without judging it:

> Given the user starts at "/sessions", when test1, then 1 element matches
> ".banner".

## The rewrite

Same journey, same app, every deduction gone.

```ts
test("refuses to join an expired session and says why", async ({ page }) => {
  await page.goto("/sessions");
  await page
    .getByRole("listitem", { name: "Design critique" })
    .getByRole("button", { name: "Join" })
    .click();

  await expect(page.getByText("Refused")).toBeVisible();
  await expect(page.getByText("This session has expired")).toBeVisible();
});
```

> Given the user starts at "/sessions", when refuses to join an expired
> session and says why, then the "Refused" text is visible and the "This
> session has expired" text is visible.
