import { expect, type Page, test } from "@playwright/test";
import { A } from "../../src/server/providers/mock/fixtures";

const node = (page: Page, address: string) => page.locator(`[data-testid=address-node][data-address="${address}"]`);
async function add(page: Page, address: string) {
  await page.getByTestId("sidebar").getByRole("tab", { name: "View" }).click();
  await page.getByLabel("Bitcoin address").fill(address);
  await page.getByRole("button", { name: "Add address" }).click();
  await expect(node(page, address)).toBeVisible();
}

test.describe("clustering and labels (mock data)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
  });

  test("investigator labels: add, verify with evidence, appear as entity, remove", async ({ page }) => {
    await add(page, A.SUSPECT_4);
    const form = page.getByTestId("add-label-form");
    await form.getByLabel("Label name").fill("Case 42 suspect");
    await form.getByLabel("Label category").selectOption("known_wallet");
    await form.getByRole("button", { name: "Add label" }).click();

    const row = page.locator('[data-testid=label-row][data-label="Case 42 suspect"]');
    await expect(row).toContainText("unverified");
    await expect(row).toContainText("source investigator");
    await expect(node(page, A.SUSPECT_4)).toContainText("Case 42 suspect");

    await row.getByRole("button", { name: "Verify…" }).click();
    await row.getByPlaceholder(/Evidence/).fill("Seized device, case file p. 12");
    await row.getByRole("button", { name: "Confirm" }).click();
    await expect(row).toContainText("verified");
    await expect(row).toContainText("Seized device, case file p. 12");
    await expect(node(page, A.SUSPECT_4)).toContainText("verified");
    await expect(page.getByTestId("entity-list")).toContainText("Case 42 suspect");
    await expect(page.getByTestId("entity-list").getByLabel("verified")).toBeVisible();

    await row.getByRole("button", { name: "Remove label Case 42 suspect" }).click();
    await expect(page.locator('[data-testid=label-row][data-label="Case 42 suspect"]')).toHaveCount(0);
  });

  test("provider labels can be verified and unverified", async ({ page }) => {
    await add(page, A.MERCHANT);
    const row = page.locator('[data-testid=label-row][data-label="LumenPay"]');
    await expect(row).toContainText("unverified");
    await row.getByRole("button", { name: "Verify…" }).click();
    await row.getByRole("button", { name: "Confirm" }).click();
    await expect(row.getByText(/verified \d{4}-/)).toBeVisible();
    await row.getByRole("button", { name: "Unverify" }).click();
    await expect(row).toContainText("unverified");
  });

  test("inferred clusters from co-spent inputs, with evidence", async ({ page }) => {
    await add(page, A.VICTIM_1);
    await node(page, A.VICTIM_1).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Explore outgoing transactions" }).click();
    await expect(node(page, A.VICTIM_2)).toBeVisible();

    await page.getByRole("button", { name: "Inferred" }).click();
    const list = page.getByTestId("cluster-list");
    await expect(list.locator("li")).toHaveCount(1);
    await expect(node(page, A.VICTIM_1)).toHaveAttribute("data-cluster", /^local:/);
    const c = await node(page, A.VICTIM_1).getAttribute("data-cluster");
    await expect(node(page, A.VICTIM_2)).toHaveAttribute("data-cluster", c!);
    await expect(node(page, A.SUSPECT_1)).not.toHaveAttribute("data-cluster", /.+/);

    await list.locator("li button").first().click();
    const panel = page.getByTestId("local-cluster");
    await expect(panel).toContainText("common-input-ownership (local)");
    await expect(panel).toContainText(A.VICTIM_2);

    // Solo focus dims everything outside the cluster.
    await list.getByRole("button", { name: "Focus cluster" }).click();
    await expect(node(page, A.SUSPECT_1)).toHaveAttribute("data-dimmed", "true");
    await expect(node(page, A.VICTIM_2)).not.toHaveAttribute("data-dimmed", "true");
  });

  test("category filter hides entity types", async ({ page }) => {
    await add(page, A.MIXER_1);
    await add(page, A.SUSPECT_1);
    await page.getByTestId("category-filters").getByRole("button", { name: /Mixer/ }).click();
    await expect(node(page, A.MIXER_1)).toHaveCount(0);
    await expect(node(page, A.SUSPECT_1)).toBeVisible();
    await page.getByTestId("category-filters").getByRole("button", { name: /Mixer/ }).click();
    await expect(node(page, A.MIXER_1)).toBeVisible();
  });
});
