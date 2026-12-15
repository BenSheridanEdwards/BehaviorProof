import { expect, test } from "@playwright/test";

import { SessionsPage } from "./helpers/sessions-page";

test("shows the session list", async ({ page }) => {
  await page.goto("/sessions");
  await expect(page.getByRole("list", { name: "Sessions" })).toBeVisible();
  await expect(page.getByText("Product review")).toBeVisible();
});

test("refuses to join an expired session", async ({ page }) => {
  const sessions = new SessionsPage(page);
  await test.step("open the sessions list", async () => {
    await sessions.open();
  });
  await test.step("try to join the expired session", async () => {
    await sessions.join("Design critique");
  });
  await expect(page.getByText("Refused")).toBeVisible();
  await expect(page.getByText("This session has expired")).toBeVisible();
});

test("hides the join button for guests", async ({ page }) => {
  await page.goto("/sessions/guest");
  await expect(page.getByRole("button", { name: "Join" })).toBeHidden();
  await expect(page.getByText("Sign in to join")).toBeVisible();
  await expect(page.getByText("You are viewing as a guest")).toBeVisible();
});

test("shows an error page for a malformed session link", async ({ page }) => {
  await page.goto("/sessions/broken");
  await expect(page.getByRole("heading", { name: "Error" })).toBeVisible();
});
