import { expect, type Page, test } from "@playwright/test";
import { A } from "../../src/server/providers/mock/fixtures";

async function add(page: Page, address: string) {
  await page.getByTestId("sidebar").getByRole("tab", { name: "View" }).click();
  await page.getByLabel("Bitcoin address").fill(address);
  await page.getByRole("button", { name: "Add address" }).click();
  await expect(node(page, address)).toBeVisible();
}
const node = (page: Page, address: string) => page.locator(`[data-testid=address-node][data-address="${address}"]`);
async function menu(page: Page, address: string, item: string | RegExp) {
  await node(page, address).click({ button: "right" });
  await page.getByRole("menuitem", { name: item }).click();
}

test.describe("manual exploration (mock data)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle"); // ensure the client app has hydrated
    await expect(page.getByTestId("data-mode")).toHaveText("MOCK DATA");
  });

  test("explore outgoing expands the graph without removing existing nodes", async ({ page }) => {
    await add(page, A.MINING_POOL);
    await add(page, A.VICTIM_1);
    await menu(page, A.VICTIM_1, "Explore outgoing transactions");
    // theft tx: V1 + V2 → S1 + S2; the earlier node (mining pool) stays.
    await expect(page.getByTestId("tx-node")).toHaveCount(1);
    await expect(page.getByTestId("address-node")).toHaveCount(5);
    await expect(node(page, A.MINING_POOL)).toBeVisible();
    await expect(node(page, A.SUSPECT_1)).toHaveAttribute("data-highlighted", "true");

    // Exploring again deduplicates.
    await menu(page, A.VICTIM_1, "Explore both directions");
    await expect(page.getByTestId("tx-node")).toHaveCount(2); // + pool-payout (incoming)
    await expect(page.getByTestId("address-node")).toHaveCount(6); // + exchange hot 1

    await page.getByTestId("bottom-panel").getByRole("tab", { name: "Exploration" }).click();
    await expect(page.getByTestId("exploration-history").locator("tbody tr")).toHaveCount(2);
  });

  test("filters: amount, mempool and known-entity exclusion", async ({ page }) => {
    await add(page, A.SUSPECT_1);
    // Amount filter via dialog (per counterparty): no sender or receiver of S1 moved ≥ 2.5 BTC.
    await menu(page, A.SUSPECT_1, "Explore with filters…");
    const dlg = page.getByTestId("explore-dialog");
    await dlg.getByLabel("Min BTC").fill("2.5");
    await dlg.getByRole("button", { name: "Explore", exact: true }).click();
    await expect(page.getByText("No matching transactions")).toBeVisible();
    await expect(page.getByTestId("tx-node")).toHaveCount(0);

    // Sidebar defaults: exclude mempool → incoming = theft only.
    await page.getByTestId("sidebar").getByRole("tab", { name: "Exploration" }).click();
    await page.getByLabel("Include mempool (unconfirmed)").first().uncheck();
    await menu(page, A.SUSPECT_1, "Explore incoming transactions");
    await expect(page.getByTestId("tx-node")).toHaveCount(1);
    await expect(node(page, A.VICTIM_1)).toBeVisible();
    await expect(node(page, A.SUSPECT_4)).toHaveCount(0);

    // Known-entity exclusion: S3 → (exchange, S2); exchange not added.
    await add(page, A.SUSPECT_3);
    await page.getByTestId("sidebar").getByRole("tab", { name: "Exploration" }).click();
    await page.getByLabel(/Don.t add known entities/).first().check();
    await menu(page, A.SUSPECT_3, "Explore outgoing transactions");
    await expect(node(page, A.SUSPECT_2)).toBeVisible();
    await expect(node(page, A.EXCHANGE_HOT_1)).toHaveCount(0);
    await page.getByTestId("bottom-panel").getByRole("tab", { name: "Exploration" }).click();
    await expect(page.getByTestId("exploration-history")).toContainText("KestrelExchange.com");
  });

  test("min BTC in manual exploration applies per counterparty", async ({ page }) => {
    await add(page, A.VICTIM_1);
    await menu(page, A.VICTIM_1, "Explore with filters…");
    const dlg = page.getByTestId("explore-dialog");
    await dlg.getByRole("button", { name: "Outgoing" }).click();
    await dlg.getByLabel("Min BTC").fill("1");
    await dlg.getByRole("button", { name: "Explore", exact: true }).click();
    await expect(node(page, A.SUSPECT_1)).toBeVisible(); // received 1.8
    await expect(node(page, A.SUSPECT_2)).toHaveCount(0); // received 0.6999
    await expect(node(page, A.VICTIM_2)).toHaveCount(0); // co-input, not a counterparty
    await expect(page.getByTestId("tx-node")).toContainText("not on graph");
  });

  test("time range filter excludes older history", async ({ page }) => {
    await add(page, A.VICTIM_1);
    await page.getByTestId("sidebar").getByRole("tab", { name: "Exploration" }).click();
    await page.locator("#sb-range").selectOption("24h");
    await menu(page, A.VICTIM_1, "Explore both directions");
    await expect(page.getByText("No matching transactions")).toBeVisible();
    await page.locator("#sb-range").selectOption("custom");
    await page.locator("#sb-from").fill("2026-07-20");
    await page.locator("#sb-to").fill("2026-08-01");
    await menu(page, A.VICTIM_1, "Explore both directions");
    await expect(page.getByTestId("tx-node")).toHaveCount(1); // theft (2026-07-27) only
  });

  test("find path highlights the chain in the loaded graph", async ({ page }) => {
    await add(page, A.VICTIM_1);
    await menu(page, A.VICTIM_1, "Explore outgoing transactions");
    await expect(node(page, A.SUSPECT_1)).toBeVisible();
    await menu(page, A.SUSPECT_1, "Explore outgoing transactions");
    await expect(node(page, A.MIXER_1)).toBeVisible();

    await menu(page, A.VICTIM_1, "Find path to another address…");
    await page.getByTestId("path-dialog").getByRole("button", { name: /bc1qxlmlv2a4/ }).click();
    await expect(page.getByText("Path found: 2 transaction hops")).toBeVisible();
    await expect(node(page, A.MIXER_1)).toHaveAttribute("data-highlighted", "true");
    await expect(node(page, A.SUSPECT_2)).not.toHaveAttribute("data-highlighted", "true");
  });

  test("show cluster addresses and add members to the graph", async ({ page }) => {
    await add(page, A.EXCHANGE_HOT_1);
    await menu(page, A.EXCHANGE_HOT_1, "Show cluster addresses");
    const panel = page.getByTestId("cluster-addresses");
    await expect(panel.locator("tbody tr")).toHaveCount(3);
    await panel.getByRole("button", { name: /Add 2 to graph/ }).click();
    await expect(page.getByTestId("address-node")).toHaveCount(3);
  });
});
