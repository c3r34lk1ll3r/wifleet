// [M2] Smoke test for the UI audit's checks: sign up, add an unreachable
// device, visit every route, and assert that
//   - no page logs an antd deprecation / misuse warning ("[antd: …");
//   - with the device offline, the offline banner shows and the Attacks
//     page's Start buttons are disabled (U2);
//   - Test connection explains an unreachable agent (U4).
import { expect, test, type ConsoleMessage } from "@playwright/test";

const ROUTES = [
  "/",
  "/access-points",
  "/clients",
  "/probes",
  "/spectrum-analysis",
  "/handshakes",
  "/attacks",
  "/rogue-ap",
  "/defense/threats",
  "/defense/config",
  "/defense/siem",
  "/reports",
  "/devices",
  "/settings",
];

// An unused loopback port: the connection is refused. (Not a well-known
// "discard" port like 9: fetch blocks those, and antd's URL rule wants 2+ digits.)
const UNREACHABLE = "http://127.0.0.1:59999/api";

test("smoke: sign up, unreachable device, every route", async ({ page }) => {
  const antdWarnings: string[] = [];
  page.on("console", (msg: ConsoleMessage) => {
    if (msg.text().includes("[antd:")) antdWarnings.push(`${page.url()}: ${msg.text().slice(0, 200)}`);
  });

  // Sign up (lands on the dashboard's setup card: no device yet).
  const email = `smoke-${Date.now()}@example.com`;
  await page.goto("/signup");
  await page.getByPlaceholder("Email").fill(email);
  await page.getByPlaceholder("Password", { exact: true }).fill("Smoke-test-123!");
  await page.getByPlaceholder("Confirm Password").fill("Smoke-test-123!");
  await page.getByRole("button", { name: "Sign Up" }).click();
  await expect(page).toHaveURL(/\/$/);

  // Add an unreachable device; Test connection says why it fails.
  await page.goto("/devices");
  await page.getByRole("button", { name: "Add device" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Device name").fill("Smoke sensor");
  await dialog.getByLabel("API URL").fill(UNREACHABLE);
  await dialog.getByRole("button", { name: "Test connection" }).click();
  await expect(dialog.getByText("Connection refused")).toBeVisible();
  await dialog.getByRole("button", { name: "Add device" }).click();
  await expect(page.getByRole("link", { name: "Smoke sensor" })).toBeVisible();

  // Every route renders inside the shell (no 404, no crash screen).
  for (const route of ROUTES) {
    await page.goto(route);
    await expect(page.locator(".page-container").first()).toBeVisible();
    await expect(page.getByText("Page not found")).toHaveCount(0);
    await expect(page.getByText(/page crashed/i)).toHaveCount(0);
  }

  // Offline device: banner on the dashboard, Start disabled on Attacks.
  await page.goto("/");
  await expect(page.getByText("Smoke sensor is unreachable")).toBeVisible();
  await page.goto("/attacks");
  await expect(page.getByRole("button", { name: /Start Attack/ }).first()).toBeDisabled();

  expect(antdWarnings, antdWarnings.join("\n")).toEqual([]);
});
