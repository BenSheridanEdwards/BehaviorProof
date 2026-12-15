<!-- behaviorproof-local -->

# A good E2E test

Against the fixture app. No helper. The Given is visible. Locators are what a
user would say. Every asserted outcome can be read aloud.

This is `fixture/e2e/sessions.spec.ts`, line 23, as committed.

```ts
test("hides the join button for guests", async ({ page }) => {
  await page.goto("/sessions/guest");
  await expect(page.getByRole("button", { name: "Join" })).toBeHidden();
  await expect(page.getByText("Sign in to join")).toBeVisible();
  await expect(page.getByText("You are viewing as a guest")).toBeVisible();
});
```

What BehaviorProof derives from it when no accepted wording exists:

> Given the user starts at "/sessions/guest", when hides the join button for
> guests, then the "Join" button is hidden and the "Sign in to join" text is
> visible and the "You are viewing as a guest" text is visible.

What the accepted catalogue entry in `.behaviorproof/catalogue.json` says
instead, and wins:

```json
{
  "key": "guest-join-hidden",
  "feature": "Joining a session",
  "given": "the visitor is a guest",
  "when": "the visitor opens a session",
  "then": [
    "the join button is hidden",
    "a sign-in prompt is visible",
    "a guest notice is shown"
  ],
  "testIds": ["fixture/e2e/sessions.spec.ts::215dfaf93e61"]
}
```

The graded suite in `docs/proof/fixture/inventory.md` scores it readability
100 and orientation 100.

## With a mocked backend

The same discipline once the fixture has an API. The response is the
Given, and it is in the test where a reader can see it.

```ts
test("an expired session refuses entry and says why", async ({ page }) => {
  await page.route("**/api/sessions", (route) =>
    route.fulfill({ json: [{ name: "Design critique", state: "expired" }] }),
  );
  await page.goto("/sessions");
  await page
    .getByRole("listitem", { name: "Design critique" })
    .getByRole("button", { name: "Join" })
    .click();

  await expect(page.getByText("Refused")).toBeVisible();
  await expect(page.getByText("This session has expired")).toBeVisible();
});
```

## A repeated control

One locator variable, named after the product element, so the lines read as
nouns.

```ts
test("muting the session toggles the button label", async ({ page }) => {
  await page.goto("/sessions/live");
  const MuteButton = page.getByRole("button", { name: "Mute" });

  await MuteButton.click();

  await expect(page.getByRole("button", { name: "Unmute" })).toBeVisible();
});
```

Scores: readability 100, behaviour orientation 100. Nothing to deduct.
