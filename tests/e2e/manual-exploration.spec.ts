import { expect, test } from "@playwright/test";
import { A } from "../../src/server/providers/mock/fixtures";

test.describe("investigation workspace (mock data)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle"); // ensure the client app has hydrated
    await expect(page.getByTestId("data-mode")).toHaveText("MOCK DATA");
  });

  test("rejects invalid addresses client-side", async ({ page }) => {
    await page.getByLabel("Bitcoin address").fill("bc1qgp6ch3zl2xacxnlj2jfk79mntdftu9naezkc78");
    await page.getByRole("button", { name: "Add address" }).click();
    await expect(page.getByText("Invalid Bitcoin address")).toBeVisible();
    await expect(page.getByTestId("address-node")).toHaveCount(0);
  });

  test("adds addresses, shows provenance, clusters and unverified labels", async ({ page }) => {
    await page.getByLabel("Bitcoin address").fill(A.EXCHANGE_HOT_1);
    await page.getByRole("button", { name: "Add address" }).click();
    await expect(page.locator(`[data-testid=address-node][data-address="${A.EXCHANGE_HOT_1}"]`)).toBeVisible();

    const details = page.getByTestId("address-details");
    await expect(details.getByText("KestrelExchange.com").first()).toBeVisible();
    await expect(details.getByText("unverified")).toBeVisible();
    await expect(details.getByText("provider-reported")).toBeVisible();
    await expect(details.getByTestId("provenance").first()).toContainText("mock");

    // A second address coexists in the same graph.
    await page.getByLabel("Bitcoin address").fill(A.SUSPECT_1);
    await page.getByRole("button", { name: "Add address" }).click();
    await expect(page.getByTestId("address-node")).toHaveCount(2);
  });

  test("lists transactions, adds one to the bipartite graph and toggles the address view", async ({ page }) => {
    await page.getByLabel("Bitcoin address").fill(A.VICTIM_1);
    await page.getByRole("button", { name: "Add address" }).click();
    await expect(page.getByTestId("address-node")).toHaveCount(1);

    await page.getByRole("tab", { name: "Transactions" }).click();
    const list = page.getByTestId("tx-list");
    await expect(list.locator("tbody tr")).toHaveCount(2);
    // The theft tx (multi-input/multi-output) is the most recent → first row.
    await list.getByRole("button", { name: "Graph" }).first().click();

    await expect(page.getByTestId("tx-node")).toHaveCount(1);
    await expect(page.getByTestId("address-node")).toHaveCount(4); // V1, V2 (inputs) + S1, S2 (outputs)
    await expect(page.getByTestId("tx-details")).toContainText("Bitcoin does not record which input funded which output");

    await page.getByRole("button", { name: "Address only" }).click();
    await expect(page.getByTestId("tx-node")).toHaveCount(0);
    await expect(page.getByTestId("address-node")).toHaveCount(4);
    const projectedPaths = page.locator(".react-flow__edge-path");
    await expect(projectedPaths).not.toHaveCount(0);
    expect(
      await projectedPaths.evaluateAll((paths) =>
        paths.every((path) => !(path.getAttribute("style") ?? "").includes("stroke-dasharray")),
      ),
    ).toBe(true);
  });

  test("context menu removes a node", async ({ page }) => {
    await page.getByLabel("Bitcoin address").fill(A.MIXER_1);
    await page.getByRole("button", { name: "Add address" }).click();
    const node = page.getByTestId("address-node");
    await expect(node).toHaveCount(1);
    await node.click({ button: "right" });
    await expect(page.getByTestId("node-menu")).toBeVisible();
    await page.getByRole("menuitem", { name: "Remove from graph" }).click();
    await expect(page.getByTestId("address-node")).toHaveCount(0);
  });

  test("provider health tab shows routing and circuit state", async ({ page }) => {
    await page.getByRole("tab", { name: "Providers" }).click();
    const panel = page.getByTestId("providers");
    await expect(panel.getByText("Mock (fixtures)")).toBeVisible();
    await expect(panel.getByText("Tokenview")).toBeVisible();
    await panel.getByRole("button", { name: "Probe providers" }).click();
    await expect(panel.getByText(/tip 978700/)).toBeVisible();
  });
});

test("sidebar groups controls into View and Exploration tabs", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const sidebar = page.getByTestId("sidebar");
  // View tab (default): address entry, search, view, clusters, entities.
  await expect(sidebar.getByRole("tab", { name: "View" })).toHaveAttribute("aria-selected", "true");
  await expect(sidebar.getByLabel("Bitcoin address")).toBeVisible();
  await expect(sidebar.getByRole("heading", { name: /Clusters/ })).toBeVisible();
  await expect(sidebar.getByRole("heading", { name: "Manual exploration" })).toHaveCount(0);
  // Exploration tab: manual exploration + automatic tracing only.
  await sidebar.getByRole("tab", { name: "Exploration" }).click();
  await expect(sidebar.getByRole("heading", { name: "Manual exploration" })).toBeVisible();
  await expect(sidebar.getByRole("heading", { name: "Automatic tracing" })).toBeVisible();
  await expect(sidebar.getByLabel("Bitcoin address")).toHaveCount(0);
});
