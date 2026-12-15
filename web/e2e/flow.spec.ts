import { type Page, expect, test } from "@playwright/test";

/** Gives the page a software passkey, so wallet creation and signing run without a person. */
async function virtualPasskey(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}

async function openAddress(page: Page, life: "Standard" | "Time-lapse") {
  await page.goto("/open");
  await page.fill("#wallet-name", "Test wallet");
  await page.getByRole("button", { name: "Make a passkey wallet" }).click();
  await expect(page.locator("#wallet-address")).toHaveValue(/^C[A-Z2-7]{55}$/);
  await page.getByText(life, { exact: true }).click();
  await page.getByRole("button", { name: "Open my letterbox" }).click();
  await expect(page.locator(".opened .rubber")).toContainText("CHECKED ON CHAIN");
  await expect(page.locator(".opened .rubber")).toContainText("8 OF 8");
  await page.getByRole("link", { name: "Go to my address" }).click();
  await expect(page).toHaveURL(/\/a\/G[A-Z2-7]{55}$/);
}

test("the home page checks its own address in the browser", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".hero .rubber")).toContainText("8 OF 8");
  await page.locator("#problem").scrollIntoViewIfNeeded();
  await expect(page.locator(".tryit-bad")).toContainText("REFUSED");
  await expect(page.locator(".tryit-ok")).toContainText("ACCEPTED");
  await page.locator("#proof").scrollIntoViewIfNeeded();
  await expect(page.locator(".declaration-form footer")).toContainText("8 of 8 confirmed by this browser");
  await page.fill("#any-address", "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF");
  await page.getByRole("button", { name: "Check it" }).click();
  await expect(page.locator(".declaration-verdict")).toContainText("Do not pay this address");
});

test("an unknown page says so", async ({ page }) => {
  const response = await page.goto("/no-such-page");
  expect(response?.status()).toBe(404);
  await expect(page.locator("h1")).toContainText("Not known");
});

test("a passkey wallet gets an address, is paid by the exchange and spends the money", async ({ page }) => {
  await virtualPasskey(page);
  await openAddress(page, "Standard");

  await page.getByRole("button", { name: "Withdraw 25 USD" }).click();
  await expect(page.locator(".activity-in")).toContainText("25.00 USD paid in");
  await expect(page.locator(".activity-out")).toContainText("25.00 USD forwarded to the wallet");
  await expect(page.locator(".balances")).toContainText("25.00");

  const { exchange } = await (await page.request.get("/api/config")).json();
  await page.fill("#send-to", exchange);
  await page.fill("#send-amount", "10");
  await page.getByRole("button", { name: "Send with my passkey" }).click();
  await expect(page.locator(".panel-send .panel-done")).toContainText("Sent");
  await expect(page.locator(".balances")).toContainText("15.00");
});

test("a time-lapse address renews, reaches its last period and ends", async ({ page }) => {
  await virtualPasskey(page);
  await openAddress(page, "Time-lapse");

  await page.getByRole("button", { name: "Withdraw 25 USD" }).click();
  await expect(page.locator(".activity-out")).toContainText("forwarded to the wallet");
  await expect(page.locator(".page h1")).toContainText("last period", { timeout: 400_000 });
  await expect(page.locator(".page h1")).toContainText("Ended", { timeout: 400_000 });
  // The first try of each of the three periods was posted for both assets.
  await expect(page.locator(".activity-link")).toHaveCount(6);
  await expect(page.locator(".panel-warning")).toContainText("has ended");
});
