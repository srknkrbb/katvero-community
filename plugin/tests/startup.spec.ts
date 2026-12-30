import { test, expect } from "@grafana/plugin-e2e";

test("Katvero renders after Grafana loads the plugin", async ({
  gotoAppPage,
  page,
}) => {
  await gotoAppPage({ pluginId: "katvero-signalbrief-app" });
  const nav = page.getByRole("navigation", { name: "Workspace" });
  await expect(
    nav.getByRole("button", { name: "Overview", exact: true }),
  ).toBeVisible();
  await nav.getByRole("button", { name: "Ask Katvero", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Ask Katvero" }),
  ).toBeVisible();
});
