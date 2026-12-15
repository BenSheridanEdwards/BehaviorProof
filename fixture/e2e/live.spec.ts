import { expect, test } from "@playwright/test";

import { reconnect } from "./helpers/live-session";

test("resumes the transcript after reconnect", async ({ page }) => {
  await reconnect(page);
  await expect(page.getByText("Connected")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Transcript" })).toBeVisible();
});

for (const audience of ["live", "guest"]) {
  test(`shows the session heading for the ${audience} view`, async ({
    page,
  }) => {
    await page.goto(`/sessions/${audience}`);
    await expect(
      page.getByRole("heading", { name: "Product review" }),
    ).toBeVisible();
  });
}
