import { expect, type Page, test } from "@playwright/test";
import { A } from "../../src/server/providers/mock/fixtures";

const node = (page: Page, address: string) => page.locator(`[data-testid=address-node][data-address="${address}"]`);
async function add(page: Page, address: string) {
  await page.getByTestId("sidebar").getByRole("tab", { name: "View" }).click();
  await page.getByLabel("Bitcoin address").fill(address);
  await page.getByRole("button", { name: "Add address" }).click();
  await expect(node(page, address)).toBeVisible();
}

test.describe("automatic tracing (mock data)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
  });

  test("default trace stops at mixers and exchanges", async ({ page }) => {
    await add(page, A.VICTIM_1);
    await node(page, A.VICTIM_1).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Trace from this address…" }).click();
    const dlg = page.getByTestId("trace-dialog");
    await expect(dlg.locator("#tr-sources")).toHaveValue(A.VICTIM_1);
    await expect(dlg.getByTestId("trace-stop-categories").getByRole("button", { name: "Exchange" })).toHaveAttribute("aria-pressed", "true");
    await expect(dlg.getByTestId("trace-stop-categories").getByRole("button", { name: "Mixer" })).toHaveAttribute("aria-pressed", "true");
    await dlg.getByRole("button", { name: "Start trace" }).click();

    const result = page.getByTestId("trace-result");
    await expect(result).toBeVisible({ timeout: 20_000 });
    await expect(result.getByTestId("trace-stop-reason")).toContainText("Completed");
    await expect(result.getByTestId("trace-terminal")).toHaveCount(3);
    await expect(result).toContainText("MurkMixer");
    await expect(result).toContainText("KestrelExchange.com");

    await expect(node(page, A.MIXER_1)).toHaveAttribute("data-trace-role", "terminal");
    await expect(node(page, A.VICTIM_1)).toHaveAttribute("data-trace-role", "source");
    // Nothing beyond the mixer.
    await expect(node(page, A.SUSPECT_4)).toHaveCount(0);
    await expect(node(page, A.MERCHANT)).toHaveCount(0);
  });

  test("incoming trace to a destination with stops disabled shows the path and a labelled estimate", async ({ page }) => {
    await add(page, A.SUSPECT_4);
    await page.getByTestId("sidebar").getByRole("tab", { name: "Exploration" }).click();
    await page.getByRole("button", { name: "New trace…" }).click();
    const dlg = page.getByTestId("trace-dialog");
    await dlg.locator("#tr-targets").fill(A.VICTIM_1);
    await dlg.getByRole("button", { name: "Incoming" }).click();
    await dlg.getByTestId("trace-stop-categories").getByRole("button", { name: "Exchange" }).click();
    await dlg.getByTestId("trace-stop-categories").getByRole("button", { name: "Mixer" }).click();
    await dlg.getByRole("button", { name: "Start trace" }).click();

    const result = page.getByTestId("trace-result");
    await expect(result.getByTestId("trace-stop-reason")).toContainText("All targets found", { timeout: 20_000 });
    const path = result.getByTestId("trace-path").first();
    await expect(path).toContainText("3 hops");
    await expect(path).toContainText("Estimated (heuristic, proportional (haircut)): ≈ 0.51428571 BTC");
    await expect(node(page, A.VICTIM_1)).toHaveAttribute("data-trace-role", "target");
    await expect(node(page, A.MIXER_1)).toHaveAttribute("data-highlighted", "true");
  });

  test("stop-at-destinations toggle off traces past the destination", async ({ page }) => {
    await add(page, A.VICTIM_1);
    await page.getByTestId("sidebar").getByRole("tab", { name: "Exploration" }).click();
    await page.getByRole("button", { name: "New trace…" }).click();
    const dlg = page.getByTestId("trace-dialog");
    const toggle = dlg.getByRole("switch", { name: "Stop at destination addresses" });
    await expect(toggle).toHaveCount(0); // only shown once destinations are entered
    await dlg.locator("#tr-targets").fill(A.SUSPECT_1);
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(dlg).toContainText("tracing continues through and past them");
    await dlg.getByRole("button", { name: "Start trace" }).click();

    const result = page.getByTestId("trace-result");
    await expect(result.getByTestId("trace-stop-reason")).toContainText("Completed", { timeout: 20_000 });
    await expect(result).toContainText("found");
    await expect(node(page, A.SUSPECT_1)).toHaveAttribute("data-trace-role", "target");
    // Reached only by tracing past the destination (stops at the mixer by default).
    await expect(node(page, A.MIXER_1)).toHaveAttribute("data-trace-role", "terminal");
  });

  test("min BTC prunes counterparties that received less", async ({ page }) => {
    await add(page, A.VICTIM_1);
    await page.getByTestId("sidebar").getByRole("tab", { name: "Exploration" }).click();
    await page.getByRole("button", { name: "New trace…" }).click();
    const dlg = page.getByTestId("trace-dialog");
    await dlg.getByTestId("trace-stop-categories").getByRole("button", { name: "Mixer" }).click();
    await dlg.locator("#tr-min").fill("1");
    await dlg.getByRole("button", { name: "Start trace" }).click();
    const result = page.getByTestId("trace-result");
    await expect(result.getByTestId("trace-stop-reason")).toBeVisible({ timeout: 20_000 });
    await expect(node(page, A.SUSPECT_1)).toBeVisible(); // received 1.8
    await expect(node(page, A.MIXER_1)).toBeVisible(); // received 1.0
    await expect(node(page, A.SUSPECT_2)).toHaveCount(0); // received 0.6999
    await expect(node(page, A.SUSPECT_4)).toHaveCount(0); // received 0.9
    await expect(result.getByTestId("trace-edges-out-of-range")).toBeVisible();
  });

  test("view the path to a stop entity and filter the graph to path addresses", async ({ page }) => {
    await add(page, A.MINING_POOL); // unrelated to the trace
    await add(page, A.VICTIM_1);
    await node(page, A.VICTIM_1).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Trace from this address…" }).click();
    await page.getByTestId("trace-dialog").getByRole("button", { name: "Start trace" }).click();
    const result = page.getByTestId("trace-result");
    await expect(result.getByTestId("trace-stop-reason")).toContainText("Completed", { timeout: 20_000 });

    // View path to the mixer stop: V1 → S1 → MurkMixer with per-hop amounts.
    const mixer = result.getByTestId("trace-terminal").filter({ hasText: "MurkMixer" });
    await mixer.getByRole("button", { name: "View path" }).click();
    const detail = mixer.getByTestId("trace-path-detail");
    await expect(detail.locator("li")).toHaveCount(3);
    await expect(detail).toContainText("paid to next 1.80000000 BTC");
    await expect(detail).toContainText("paid to next 1.00000000 BTC");
    await expect(detail).toContainText("MurkMixer");
    await expect(node(page, A.MIXER_1)).toHaveAttribute("data-highlighted", "true");

    // Only path addresses: unrelated address disappears, banner explains, "Show all" restores.
    await result.getByRole("switch", { name: "Only path addresses" }).click();
    await expect(page.getByTestId("path-focus-banner")).toBeVisible();
    await expect(node(page, A.MINING_POOL)).toHaveCount(0);
    await expect(node(page, A.VICTIM_1)).toBeVisible();
    await page.getByTestId("path-focus-banner").getByRole("button", { name: "Show all" }).click();
    await expect(node(page, A.MINING_POOL)).toBeVisible();

    // Show only this path.
    await detail.getByRole("button", { name: "Show only this path" }).click();
    await expect(page.getByTestId("address-node")).toHaveCount(3);
    await expect(page.getByTestId("tx-node")).toHaveCount(2);
    await expect(node(page, A.SUSPECT_2)).toHaveCount(0);
  });

  test("validates addresses before starting", async ({ page }) => {
    await page.getByTestId("sidebar").getByRole("tab", { name: "Exploration" }).click();
    await page.getByRole("button", { name: "New trace…" }).click();
    const dlg = page.getByTestId("trace-dialog");
    await dlg.locator("#tr-sources").fill("not-an-address");
    await dlg.getByRole("button", { name: "Start trace" }).click();
    await expect(dlg).toContainText("Invalid mainnet address: not-an-address");
  });
});
