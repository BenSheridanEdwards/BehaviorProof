import { expect, test } from "@playwright/test";

// This test opens its own browser context instead of using `page`. The
// recorder does not record such a page, so the recording is incomplete.
test("a guest wraps the order as a gift", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();

  await page.goto("/");
  await page.getByRole("button", { name: "Wrap as a gift" }).click();
  await expect(page.getByText("Gift wrapped")).toBeVisible();
  await context.close();
});
