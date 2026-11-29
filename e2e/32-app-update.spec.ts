import { expect, test, type Page } from "@playwright/test";

/** Makes the browser look like the app installed on a phone, and lets the test leave and return. */
async function asInstalledPhoneApp(page: Page) {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      query.includes("standalone") || query.includes("coarse")
        ? ({ ...original(query), matches: true } as MediaQueryList)
        : original(query);
  });
}

async function leaveAndReturn(page: Page) {
  const asked = page.waitForResponse("**/api/version");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await asked;
  await page.waitForTimeout(300);
}

const answerVersion = (page: Page, version: string) =>
  page.route("**/api/version", (route) => route.fulfill({ json: { version } }));

async function openMarked(page: Page) {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await markPage(page);
}
const markPage = (page: Page) =>
  page.evaluate(() => void ((window as unknown as { marked: boolean }).marked = true));
const stillSamePage = (page: Page) =>
  page.evaluate(() => (window as unknown as { marked?: boolean }).marked === true);

test("the phone app refreshes itself once when a new version is live", async ({ page }) => {
  await asInstalledPhoneApp(page);
  await answerVersion(page, "newer-version");
  await openMarked(page);

  const reloaded = page.waitForEvent("load");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await reloaded;
  await page.waitForLoadState("networkidle");
  expect(await stillSamePage(page)).toBe(false);

  // The server still answers differently: it does not reload again and again.
  await markPage(page);
  await leaveAndReturn(page);
  expect(await stillSamePage(page)).toBe(true);
});

test("the phone app stays as it is when nothing changed", async ({ page }) => {
  await asInstalledPhoneApp(page);
  await openMarked(page);
  await leaveAndReturn(page);
  expect(await stillSamePage(page)).toBe(true);
});

test("the update waits while someone is typing, then applies on the next screen", async ({
  page,
}) => {
  await asInstalledPhoneApp(page);
  await answerVersion(page, "newer-version");
  await openMarked(page);
  await page.locator("#email").fill("someone@example.com");
  await leaveAndReturn(page);
  expect(await stillSamePage(page)).toBe(true);
  await expect(page.locator("#email")).toHaveValue("someone@example.com");

  const reloaded = page.waitForEvent("load");
  await page.getByRole("link", { name: "שכחתי סיסמה" }).click();
  await reloaded;
  await expect(page).toHaveURL(/forgot-password/);
  expect(await stillSamePage(page)).toBe(false);
});

test("a computer is never refreshed by itself", async ({ page }) => {
  let asked = 0;
  await page.route("**/api/version", (route) => {
    asked++;
    return route.fulfill({ json: { version: "newer-version" } });
  });
  await openMarked(page);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(300);
  expect(asked).toBe(0);
  expect(await stillSamePage(page)).toBe(true);
});
