import { expect, test } from "@playwright/test";
import { A } from "../../src/server/providers/mock/fixtures";

// The app is a fixed full-viewport layout: the document itself must never scroll,
// whatever the window size or sidebar content (panels scroll internally).
for (const [w, h] of [
  [1024, 640],
  [1280, 720],
  [1600, 1000],
] as const) {
  test(`page does not scroll at ${w}x${h}`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Bitcoin address").fill(A.EXCHANGE_HOT_1);
    await page.getByRole("button", { name: "Add address" }).click();
    await expect(page.getByTestId("address-node")).toHaveCount(1);
    for (const tab of ["View", "Exploration"]) {
      await page.getByTestId("sidebar").getByRole("tab", { name: tab }).click();
      const { sh, ch } = await page.evaluate(() => ({ sh: document.scrollingElement!.scrollHeight, ch: window.innerHeight }));
      expect(sh, `document height on sidebar tab ${tab}`).toBe(ch);
    }
    await page.mouse.move(w / 2, h - 50);
    await page.mouse.wheel(0, 2000);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
}
