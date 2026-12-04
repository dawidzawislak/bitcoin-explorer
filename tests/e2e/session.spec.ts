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

async function buildGraph(page: Page) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Bitcoin address").fill(A.VICTIM_1);
  await page.getByRole("button", { name: "Add address" }).click();
  await node(page, A.VICTIM_1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Explore outgoing transactions" }).click();
  await expect(page.getByTestId("tx-node")).toHaveCount(1);
}

test("a page refresh restores the investigation; Start fresh clears it", async ({ page }) => {
  await buildGraph(page);
  await expect(page.getByTestId("save-status")).toContainText("Draft saved locally");
  await page.reload();
  await expect(page.getByText("Restored your previous session")).toBeVisible();
  await expect(page.getByTestId("tx-node")).toHaveCount(1);
  await expect(node(page, A.SUSPECT_1)).toBeVisible();

  await page.getByRole("button", { name: "Start fresh" }).click();
  await expect(page.getByTestId("address-node")).toHaveCount(0);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("address-node")).toHaveCount(0);
});

test("current project is remembered and its server autosave restores the graph", async ({ page }) => {
  test.skip(!process.env.E2E_DATABASE_URL, "needs E2E_DATABASE_URL (PostgreSQL)");
  await buildGraph(page);
  const name = `E2E autosave ${Date.now()}`;
  await page.getByTestId("project-menu").click();
  await page.getByRole("menuitem", { name: "New project…" }).click();
  const dlg = page.getByTestId("new-project-dialog");
  await dlg.getByLabel("Name").fill(name);
  await dlg.getByLabel(/first snapshot/).uncheck();
  await dlg.getByRole("button", { name: "Create" }).click();
  // Change the graph → project autosave (debounced ~8 s).
  await node(page, A.SUSPECT_1).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Explore outgoing transactions" }).click();
  await expect(page.getByTestId("tx-node")).toHaveCount(2);
  await expect(page.getByTestId("save-status")).toContainText("Autosaved to project", { timeout: 20_000 });

  // Simulate a browser without the local draft: only the project id remains.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("bfe:session:v1")!);
    s.draft = null;
    localStorage.setItem("bfe:session:v1", JSON.stringify(s));
  });
  await page.reload();
  await expect(page.getByText(`Restored autosave of “${name}”`)).toBeVisible();
  await expect(page.getByTestId("tx-node")).toHaveCount(2);
  await expect(page.getByTestId("project-menu")).toContainText(name);

});
