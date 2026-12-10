import { expect, test } from "@playwright/test";

const ADMIN_USERNAME = process.env.PLAYWRIGHT_USERNAME || process.env.PANEL_SEED_ADMIN || "admin";
const ADMIN_PASSWORD = process.env.PLAYWRIGHT_PASSWORD || process.env.PANEL_SEED_PASSWORD || "CloudDeck2026x7";

const AUTHENTICATED_ROUTES = [
  "/",
  "/databases",
  "/databases/studio",
  "/backups",
  "/monitoring",
  "/security",
  "/settings",
];

test.describe("CloudDeck Panel smoke tests", () => {
  test("redirects unauthenticated users to /login", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("renders the login page", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await expect(page.locator('input[name="username"]')).toBeVisible();
    await expect(page.locator('input[name="password"]')).toBeVisible();
    await expect(page.getByRole("button", { name: /sign in/i })).toBeVisible();
  });

  test("authenticates and navigates across core dashboard routes", async ({ page }) => {
    await page.goto("/login");
    await page.locator('input[name="username"]').fill(ADMIN_USERNAME);
    await page.locator('input[name="password"]').fill(ADMIN_PASSWORD);
    await page.getByRole("button", { name: /sign in/i }).click();

    await expect(page).toHaveURL(/\/$/);

    for (const route of AUTHENTICATED_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `Unexpected status for ${route}`).toBeLessThan(500);
      await expect(page).not.toHaveURL(/\/login$/);
      await expect(page.locator("body")).toBeVisible();
    }
  });
});
