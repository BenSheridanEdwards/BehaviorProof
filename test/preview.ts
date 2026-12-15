import { extractTestFacts } from "../src/extract.js";

export const previewSupport = `
  export async function openPreview(page, id) {
    const frame = page.frameLocator('iframe[title="Preview"]');
    await waitForReady(frame, id);
    return frame;
  }
  export async function waitForReady(root, id) {
    await root.getByRole('button', { name: 'SHOW ALL', exact: true }).click();
    await root.getByRole('button', { name: /^chart(?: |$)/i }).click();
  }`;

export function readPreview(body: string, support = previewSupport) {
  return extractTestFacts(
    "tests/preview-browser.test.ts",
    `
      import test from 'node:test';
      import { chromium } from 'playwright';
      import { openPreview } from './support/preview';
      test('opens a scenario preview', async () => {
        const page = await (await chromium.launch()).newPage();
        await page.goto('/catalogue');
        ${body}
        await page.getByRole('heading', { name: 'Preview' }).waitFor();
      });`,
    {
      resolve: (specifier) =>
        specifier === "./support/preview"
          ? { path: "tests/support/preview.ts", source: support }
          : undefined,
    },
  )[0]!;
}
