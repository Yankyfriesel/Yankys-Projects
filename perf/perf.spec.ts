import { expect, test, type Page } from "@playwright/test";

/**
 * Speed check. For every screen: a full page load (from the address bar) and a click from the
 * menu, in milliseconds, until the screen's title is on the page. The phone runs with a slow
 * processor and a mobile network, as a phone in the factory would.
 * Run: sh manual/server.sh  (in one window), then
 *      pnpm exec playwright test -c perf/playwright.config.ts
 */
const OWNER = { email: "manager@example.com", first: "e2e-owner-password", next: "Tz7!kQm29rLw" };
const SCREENS = [
  "/dashboard",
  "/receiving",
  "/vendor-receiving",
  "/inventory",
  "/catalog",
  "/shipping-labels",
  "/admin",
  "/settings",
];

async function signIn(page: Page, password: string) {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.locator("#email").fill(OWNER.email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
}

async function ownerSession(page: Page) {
  await signIn(page, OWNER.next);
  const reached = await page.waitForURL(/\/dashboard/, { timeout: 8000 }).then(
    () => true,
    () => false,
  );
  if (!reached) {
    await signIn(page, OWNER.first);
    await expect(page).toHaveURL(/\/change-password/);
    await page.waitForLoadState("networkidle");
    await page.locator("#newPassword").fill(OWNER.next);
    await page.locator("#confirmPassword").fill(OWNER.next);
    await page.locator("button[type=submit]").click();
    await expect(page).toHaveURL(/\/dashboard/);
  }
}

test("how fast the screens open", async ({ page, context }, info) => {
  const phone = info.project.name === "phone";
  await ownerSession(page);
  if (process.env.PERF_SLOW) {
    // Priority answering slowly (5 seconds a call), as the real one does when its answers are not kept.
    await page.goto("/settings?section=priority");
    await page.getByRole("radio").nth(1).click();
    await page.waitForLoadState("networkidle");
  }
  if (phone) {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 80,
      downloadThroughput: (4 * 1024 * 1024) / 8,
      uploadThroughput: (1 * 1024 * 1024) / 8,
    });
  }

  const bytes = { js: 0, css: 0, font: 0, other: 0, requests: 0 };
  page.on("response", async (response) => {
    const type = response.request().resourceType();
    const length = Number(response.headers()["content-length"] ?? 0);
    bytes.requests++;
    if (type === "script") bytes.js += length;
    else if (type === "stylesheet") bytes.css += length;
    else if (type === "font") bytes.font += length;
    else bytes.other += length;
  });

  const rows: string[] = [];
  const title = page.locator("main h1").first();

  for (const path of SCREENS) {
    // A full load from the address bar.
    const t0 = Date.now();
    const response = await page.goto(path, { waitUntil: "commit" });
    const ttfb = Date.now() - t0;
    const status = response?.status() ?? 0;
    await title.waitFor({ state: "visible", timeout: 30_000 }).catch(() => {});
    const shown = Date.now() - t0;
    await page.waitForLoadState("load");
    const loaded = Date.now() - t0;
    rows.push(
      `${phone ? "phone  " : "desktop"} load  ${path.padEnd(18)} status ${status}  first byte ${String(ttfb).padStart(5)} ms  title ${String(shown).padStart(5)} ms  loaded ${String(loaded).padStart(5)} ms`,
    );
  }

  // Clicks from the menu, starting on the dashboard.
  for (const path of SCREENS.slice(1)) {
    await page.goto("/dashboard", { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => {});
    if (phone) await page.locator(".sticky.lg\\:hidden button").first().click();
    const link = (phone ? page.getByRole("dialog") : page.locator("aside"))
      .locator(`a[href="${path}"]`)
      .first();
    await link.waitFor({ state: "visible" });
    const t0 = Date.now();
    await link.click();
    // Anything new on the page counts as feedback: the path changes or a loading placeholder shows.
    await page
      .waitForFunction(
        (p) => location.pathname === p || !!document.querySelector("[data-loading]"),
        path,
        { timeout: 30_000 },
      )
      .catch(() => {});
    const feedback = Date.now() - t0;
    await title.waitFor({ state: "visible", timeout: 30_000 }).catch(() => {});
    await page
      .waitForFunction((p) => location.pathname === p, path, { timeout: 30_000 })
      .catch(() => {});
    const shown = Date.now() - t0;
    rows.push(
      `${phone ? "phone  " : "desktop"} click ${path.padEnd(18)} feedback ${String(feedback).padStart(5)} ms  title ${String(shown).padStart(5)} ms`,
    );
  }

  console.log(
    `\n=== ${info.project.name} ===\n${rows.join("\n")}\ndownloaded (declared sizes): js ${Math.round(bytes.js / 1024)} KB, css ${Math.round(bytes.css / 1024)} KB, fonts ${Math.round(bytes.font / 1024)} KB, requests ${bytes.requests}`,
  );
});
