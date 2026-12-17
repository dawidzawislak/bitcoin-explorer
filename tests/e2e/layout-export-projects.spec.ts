import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

// E2E projects are created in E2E_DATABASE_URL, which may be a developer's local database:
// always delete them, even when a test fails.
test.afterEach(async ({ request }) => {
  if (!process.env.E2E_DATABASE_URL) return;
  const res = await request.get("/api/projects");
  if (!res.ok()) return;
  const { projects } = await res.json();
  for (const p of projects.filter((x: { name: string }) => x.name.startsWith("E2E "))) await request.delete(`/api/projects/${p.id}`);
});
import { A } from "../../src/server/providers/mock/fixtures";

const node = (page: Page, address: string) => page.locator(`[data-testid=address-node][data-address="${address}"]`);
async function add(page: Page, address: string) {
  await page.getByTestId("sidebar").getByRole("tab", { name: "View" }).click();
  await page.getByLabel("Bitcoin address").fill(address);
  await page.getByRole("button", { name: "Add address" }).click();
  await expect(node(page, address)).toBeVisible();
}
async function exploreOut(page: Page, address: string) {
  await node(page, address).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Explore outgoing transactions" }).click();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
});

test("auto layout arranges nodes left → right by fund flow without overlaps", async ({ page }) => {
  await add(page, A.VICTIM_1);
  await exploreOut(page, A.VICTIM_1);
  await expect(node(page, A.SUSPECT_1)).toBeVisible();
  await exploreOut(page, A.SUSPECT_1);
  await expect(node(page, A.MIXER_1)).toBeVisible();
  await page.waitForTimeout(600); // fit animation
  const box = async (a: string) => (await node(page, a).boundingBox())!;
  const [v1, s1, m1] = [await box(A.VICTIM_1), await box(A.SUSPECT_1), await box(A.MIXER_1)];
  expect(v1.x).toBeLessThan(s1.x);
  expect(s1.x).toBeLessThan(m1.x);
  const boxes = await page.locator("[data-testid=address-node], [data-testid=tx-node]").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      expect(a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom, `nodes ${i} and ${j} overlap`).toBe(false);
    }
  await expect(page.getByTestId("layout-toolbar").getByRole("button", { name: "Auto layout" })).toBeVisible();
});

test("export investigation JSON and re-import it", async ({ page }, info) => {
  await add(page, A.VICTIM_1);
  await exploreOut(page, A.VICTIM_1);
  await expect(page.getByTestId("tx-node")).toHaveCount(1);

  await page.getByTestId("export-menu").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: /Investigation \(JSON/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^bfe-investigation-.*\.json$/);
  const path = info.outputPath("investigation.json");
  await download.saveAs(path);
  const file = JSON.parse(readFileSync(path, "utf8"));
  expect(file).toMatchObject({ format: "bitcoin-flow-explorer/investigation", version: 1 });
  expect(file.graph.addresses).toContain(A.SUSPECT_1);

  await page.getByRole("button", { name: "Clear graph" }).click();
  await expect(page.getByTestId("address-node")).toHaveCount(0);
  await expect(page.getByTestId("import-button")).toBeVisible();
  await page.getByTestId("import-input").setInputFiles(path);
  await expect(page.getByText("Investigation imported")).toBeVisible();
  await expect(page.getByTestId("tx-node")).toHaveCount(1);
  await expect(node(page, A.SUSPECT_1)).toBeVisible();
});

test("export the current graph as PNG, PDF, and SVG", async ({ page }, info) => {
  await add(page, A.VICTIM_1);
  await exploreOut(page, A.VICTIM_1);
  await expect(page.getByTestId("tx-node")).toHaveCount(1);

  for (const [menuName, extension] of [
    ["Graph as PNG", "png"],
    ["Graph as PDF", "pdf"],
    ["Graph as SVG", "svg"],
  ] as const) {
    await page.getByTestId("export-menu").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: menuName }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(new RegExp(`^bfe-graph-.*\\.${extension}$`));
    const path = info.outputPath(`graph.${extension}`);
    await download.saveAs(path);
    expect(readFileSync(path).byteLength).toBeGreaterThan(100);
  }
});

test("CSV export of transaction inputs/outputs", async ({ page }, info) => {
  await add(page, A.VICTIM_1);
  await exploreOut(page, A.VICTIM_1);
  await expect(page.getByTestId("tx-node")).toHaveCount(1);
  await page.getByTestId("export-menu").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Inputs & outputs (CSV)" }).click()]);
  const path = info.outputPath("io.csv");
  await download.saveAs(path);
  const lines = readFileSync(path, "utf8").trim().split("\r\n");
  expect(lines[0]).toBe("txid,role,index,address,value_sats,value_btc,prev_txid,prev_vout,spent_by_txid");
  expect(lines.filter((l) => l.includes(",output,"))).toHaveLength(2);
});

test("projects: save a snapshot and reopen it", async ({ page }) => {
  test.skip(!process.env.E2E_DATABASE_URL, "needs E2E_DATABASE_URL (PostgreSQL)");
  await add(page, A.VICTIM_1);
  await exploreOut(page, A.VICTIM_1);
  await expect(page.getByTestId("tx-node")).toHaveCount(1);

  const name = `E2E ${Date.now()}`;
  await page.getByTestId("project-menu").click();
  await page.getByRole("menuitem", { name: "New project…" }).click();
  const dlg = page.getByTestId("new-project-dialog");
  await dlg.getByLabel("Name").fill(name);
  await dlg.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText(`Snapshot saved to “${name}”`)).toBeVisible();
  await expect(page.getByTestId("project-menu")).toContainText(name);

  await page.getByRole("button", { name: "Clear graph" }).click();
  await expect(page.getByTestId("address-node")).toHaveCount(0);

  await page.getByTestId("project-menu").click();
  await page.getByRole("menuitem", { name: "Open project…" }).click();
  const open = page.getByTestId("open-project-dialog");
  await open.getByTestId("project-list").getByRole("button", { name: new RegExp(name) }).click();
  await open.getByTestId("snapshot-list").getByRole("button", { name: "Open" }).first().click();
  await expect(page.getByTestId("tx-node")).toHaveCount(1);
  await expect(node(page, A.SUSPECT_2)).toBeVisible();

});

test("projects without a database show a clear message", async ({ page }) => {
  test.skip(!!process.env.E2E_DATABASE_URL, "database configured");
  await page.getByTestId("project-menu").click();
  await page.getByRole("menuitem", { name: "Open project…" }).click();
  await expect(page.getByTestId("open-project-dialog")).toContainText("Projects need PostgreSQL");
});
