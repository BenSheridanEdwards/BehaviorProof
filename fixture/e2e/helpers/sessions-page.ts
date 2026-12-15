import type { Page } from "@playwright/test";

// A small page object: the kind of helper real suites use everywhere.
export class SessionsPage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto("/sessions");
  }

  async join(sessionName: string): Promise<void> {
    await this.page
      .getByRole("listitem")
      .filter({ hasText: sessionName })
      .getByRole("button", { name: "Join" })
      .click();
  }
}
