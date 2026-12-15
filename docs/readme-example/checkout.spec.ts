import { expect, test } from "@playwright/test";

test("a guest pays and sees the payment confirmed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pay" }).click();
  await expect(page.getByRole("status")).toHaveText(
    "Payment complete. Thank you for your order.",
  );
});
