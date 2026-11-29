import { expect, test, type Page } from "@playwright/test";

/**
 * Phone check: for every screen at phone width, reports sideways scrolling, parts that stick out of
 * the screen and buttons/links smaller than 40 px, and saves a picture. Run after sh manual/server.sh:
 *   pnpm exec playwright test -c perf/playwright.config.ts phone-audit --project=phone
 */
const OWNER = { email: "manager@example.com", first: "e2e-owner-password", next: "Tz7!kQm29rLw" };
const SCREENS = [
  "/dashboard", "/receiving", "/vendor-receiving", "/inventory", "/inventory/pallets", "/catalog",
  "/shipping-labels", "/admin", "/settings", "/account",
];

async function signIn(page: Page, password: string) {
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.locator("#email").fill(OWNER.email);
  await page.locator("#password").fill(password);
  await page.locator("button[type=submit]").click();
}

test("phone layout audit", async ({ page }) => {
  await signIn(page, OWNER.next);
  if (!(await page.waitForURL(/\/dashboard/, { timeout: 8000 }).then(() => true, () => false))) {
    await signIn(page, OWNER.first);
    await page.waitForLoadState("networkidle");
    await page.locator("#newPassword").fill(OWNER.next);
    await page.locator("#confirmPassword").fill(OWNER.next);
    await page.locator("button[type=submit]").click();
    await expect(page).toHaveURL(/\/dashboard/);
  }
  const dir = process.env.PHONE_SHOTS ?? "perf/shots";
  for (const path of SCREENS) {
    await page.goto(path, { waitUntil: "load" });
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.waitForTimeout(600);
    const report = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const out: string[] = [];
      const scrollW = document.documentElement.scrollWidth;
      if (scrollW > vw) out.push(`page scrolls sideways: ${scrollW}px wide on ${vw}px screen`);
      const describe = (el: Element) =>
        `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${String(el.className).split(" ").slice(0, 3).join(".")} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
      const seen = new Set<string>();
      for (const el of document.querySelectorAll("main *")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > vw + 1 || r.left < -1) {
          // inside a scroller on purpose?
          let p: Element | null = el.parentElement, scroller = false;
          while (p && p.tagName !== "MAIN") {
            const o = getComputedStyle(p).overflowX;
            if (o === "auto" || o === "scroll") { scroller = true; break; }
            p = p.parentElement;
          }
          const d = describe(el);
          if (!scroller && !seen.has(d) && seen.size < 6) { seen.add(d); out.push(`sticks out: ${d} (${Math.round(r.left)}..${Math.round(r.right)})`); }
        }
      }
      let small = 0; const smallEx: string[] = [];
      for (const el of document.querySelectorAll("main button, main a[href], main [role=button], main select, main input:not([type=hidden])")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.height < 40 || r.width < 40) { small++; if (smallEx.length < 4) smallEx.push(`${describe(el)} ${Math.round(r.width)}x${Math.round(r.height)}`); }
      }
      if (small) out.push(`${small} small tap targets, e.g. ${smallEx.join(" | ")}`);
      return out;
    });
    console.log(`PHONE ${path}: ${report.length ? "\n  " + report.join("\n  ") : "ok"}`);
    await page.screenshot({ path: `${dir}/${path.replace(/\//g, "_")}.png`, fullPage: true });
  }
});
