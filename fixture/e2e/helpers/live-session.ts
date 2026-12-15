import type { Page } from "@playwright/test";

export async function reconnect(page: Page): Promise<void> {
  await page.goto("/sessions/live");
  await page.getByRole("button", { name: "Reconnect" }).click();
}
