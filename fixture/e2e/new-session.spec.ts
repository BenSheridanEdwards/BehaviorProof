import { expect, test } from "@playwright/test";

test("creates a new session from the form", async ({ page }) => {
  await page.goto("/sessions/new");
  await page.getByLabel("Session name").fill("Sprint retro");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText("Session created")).toBeVisible();
});
