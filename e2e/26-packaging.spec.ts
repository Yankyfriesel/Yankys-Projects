import { expect, test, type Page } from "@playwright/test";
import { openReceivingSettings, signInAsOwner } from "./helpers";

test.describe.configure({ mode: "serial" });

// The beef burger of the practice data.
const ITEM_NAME = "המבורגר בקר קלאסי 150 גר׳";
const ITEM_NUMBER = "N2015D-S";
const QR = "NF1|N2015D-S|CERT-88|201026|211026|011126";
const OTHER_QR = "NF1|N2016D-S|CERT-88|201026|211026|011126";

async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    window.print = () => {};
  });
}

/** Opens the details window of the burger in the catalog. */
async function openItem(page: Page) {
  await page.goto("/catalog");
  await page.getByRole("searchbox", { name: "Search the catalog" }).fill(ITEM_NUMBER);
  await page.getByRole("button", { name: `Open ${ITEM_NAME}` }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("a packaging type is added in the settings with its weight", async ({ page }) => {
  await signInAsOwner(page);
  await openReceivingSettings(page);

  await page.getByTestId("packaging-name").fill("E2E carton");
  await page.getByTestId("packaging-weight").fill("0,5");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByLabel("Name of E2E carton")).toHaveValue("E2E carton");
  await expect(page.getByLabel("Weight of E2E carton, in kilograms")).toHaveValue("0.5");
  await expect(page.getByTestId("category-carton")).toHaveCount(0);

  // Every box starts with the default carton of the settings.
  await page.getByTestId("packaging-default").selectOption({ label: "E2E carton · 0.50 kg" });
  await expect(page.getByText("The default was saved.")).toBeVisible();
});

test("the catalog item window has no carton choice: the default of the settings is used", async ({
  page,
}) => {
  await signInAsOwner(page);
  await openItem(page);
  await expect(page.getByRole("dialog")).toContainText(ITEM_NUMBER);
  await expect(page.getByTestId("item-packaging")).toHaveCount(0);
});

test("each item card has buttons straight to its details and to printing its labels", async ({
  page,
}) => {
  await signInAsOwner(page);
  await page.goto("/catalog");
  await page.getByRole("searchbox", { name: "Search the catalog" }).fill(ITEM_NUMBER);

  await page.getByRole("button", { name: `Details of ${ITEM_NAME}` }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(ITEM_NUMBER);
  await expect(dialog.getByRole("button", { name: "Print a label" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // Printing opens at once, and cancelling it closes the window.
  await page.getByRole("button", { name: `Print labels for ${ITEM_NAME}` }).click();
  await expect(dialog).toContainText("Print item label");
  await expect(dialog.getByLabel("Slaughter date")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});

test("pictures of the packaging settings, the catalog window and the weighing, in Hebrew", async ({
  page,
}) => {
  // Not a check: runs only with SCREENSHOTS=1, into data/screenshots.
  test.skip(!process.env.SCREENSHOTS, "set SCREENSHOTS=1 to take the pictures");
  await signInAsOwner(page);
  await page.getByTitle("עברית").click();
  await expect(page.locator("html")).toHaveAttribute("lang", "he");
  await page.setViewportSize({ width: 1280, height: 900 });
  await openReceivingSettings(page);
  await expect(page.getByTestId("packaging-name")).toBeVisible();
  await page.waitForTimeout(800);
  await page.screenshot({ path: "data/screenshots/desktop-packaging-settings.png" });

  await page.goto("/receiving");
  const scan = page.getByLabel("קוד QR שעל תווית הפריט");
  await scan.fill(QR);
  await scan.press("Enter");
  await page.getByLabel("משקל (משקל מדומה)").fill("15");
  await expect(page.getByTestId("packing-summary")).toBeVisible();
  await page.waitForTimeout(500);
  await page.screenshot({ path: "data/screenshots/desktop-packaging-receiving.png" });
});

test("the box is recorded at the scale weight less its packaging", async ({ page }) => {
  await stubPrint(page);
  await signInAsOwner(page);
  await page.goto("/receiving");
  const scan = page.getByLabel("QR code on the item label");
  await scan.fill(QR);
  await scan.press("Enter");

  const weight = page.getByLabel("Weight (simulated scale)");
  await weight.fill("15");
  await expect(page.getByTestId("packing-summary")).toContainText("E2E carton");
  await expect(page.getByTestId("recorded-weight")).toContainText("14.50 kg");

  await weight.press("Enter");
  await expect(page.getByTestId("saved-notice")).toContainText("14.50");
  const row = page.getByTestId("today-table").getByRole("row").filter({ hasText: "14.50" });
  await expect(row.first()).toBeVisible();
});

test("the carton can be changed at the scale for one box, and the next box starts with the default", async ({
  page,
}) => {
  await stubPrint(page);
  await signInAsOwner(page);
  await page.goto("/receiving");
  const carton = page.getByTestId("receiving-carton");
  await expect(carton).toBeDisabled(); // nothing scanned yet
  const scan = page.getByLabel("QR code on the item label");
  await scan.fill(QR);
  await scan.press("Enter");

  // It starts with the default carton of the settings.
  await expect(carton).toBeEnabled();
  await expect(carton.locator("option:checked")).toHaveText("E2E carton · 0.50 kg");
  const weight = page.getByLabel("Weight (simulated scale)");
  await weight.fill("15");
  await expect(page.getByTestId("recorded-weight")).toContainText("14.50 kg");

  // No carton for this box: the scale weight as it is.
  await carton.selectOption({ label: "None: the scale weight is recorded as it is" });
  await expect(page.getByTestId("packing-summary")).toHaveCount(0);
  await expect(page.getByTestId("recorded-weight")).toContainText("15.00 kg");
  await weight.press("Enter");
  await expect(page.getByTestId("saved-notice")).toContainText("15.00");

  // The next box is back to the default.
  await scan.fill(QR);
  await scan.press("Enter");
  await expect(carton.locator("option:checked")).toHaveText("E2E carton · 0.50 kg");
});

test("a carton kept for the item stays for its next boxes, and another item goes back to the default", async ({
  page,
}) => {
  await stubPrint(page);
  await signInAsOwner(page);
  await openReceivingSettings(page);
  await page.getByTestId("packaging-name").fill("E2E small");
  await page.getByTestId("packaging-weight").fill("0.25");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByLabel("Name of E2E small")).toBeVisible();

  await page.goto("/receiving");
  const scan = page.getByLabel("QR code on the item label");
  const carton = page.getByTestId("receiving-carton");
  const keep = page.getByTestId("receiving-carton-keep");
  const weight = page.getByLabel("Weight (simulated scale)");
  await scan.fill(QR);
  await scan.press("Enter");
  await carton.selectOption({ label: "E2E small · 0.25 kg" });
  await keep.click();
  await expect(keep).toHaveAttribute("aria-pressed", "true");
  await weight.fill("15");
  await expect(page.getByTestId("recorded-weight")).toContainText("14.75 kg");
  await weight.press("Enter");
  await expect(page.getByTestId("saved-notice")).toContainText("14.75");

  // The same item again: the small carton is still chosen.
  await scan.fill(QR);
  await scan.press("Enter");
  await expect(carton.locator("option:checked")).toHaveText("E2E small · 0.25 kg");
  await expect(keep).toHaveAttribute("aria-pressed", "true");

  // Another item: back to the default, and no longer kept.
  await scan.fill(OTHER_QR);
  await scan.press("Enter");
  await expect(carton.locator("option:checked")).toHaveText("E2E carton · 0.50 kg");
  await expect(keep).toHaveAttribute("aria-pressed", "false");
  // And the first item is back to the default as well.
  await scan.fill(QR);
  await scan.press("Enter");
  await expect(carton.locator("option:checked")).toHaveText("E2E carton · 0.50 kg");
});

test("with automatic printing, nothing prints while the carton is being chosen", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await stubPrint(page);
  await page.addInitScript(() => localStorage.setItem("receiving.autoPrint", "1"));
  await signInAsOwner(page);
  await page.goto("/receiving");
  const scan = page.getByLabel("QR code on the item label");
  await scan.fill(QR);
  await scan.press("Enter");
  await page.getByLabel("Weight (simulated scale)").fill("15");

  // The list is touched before the two seconds are up: nothing is saved while it is open, for
  // as long as it takes, and the screen says so.
  const carton = page.getByTestId("receiving-carton");
  await carton.focus();
  await expect(page.getByTestId("auto-print-held")).toBeVisible();
  await page.waitForTimeout(12_000);
  await expect(page.getByTestId("saved-notice")).toHaveCount(0);

  // Once chosen, and the screen touched again, the wait counts 4 seconds from the last touch.
  await carton.selectOption({ label: "E2E small · 0.25 kg" });
  await expect(page.getByTestId("auto-print-held")).toHaveCount(0);
  await page.getByTestId("recorded-weight").click();
  await page.waitForTimeout(2500);
  await expect(page.getByTestId("saved-notice")).toHaveCount(0);
  await expect(page.getByTestId("saved-notice")).toContainText("14.75", { timeout: 10_000 });
});

test("on a computer screen the weighing panel fits whole, and stays while the list scrolls", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAsOwner(page);
  await page.goto("/receiving");
  const scan = page.getByLabel("QR code on the item label");
  await scan.fill(QR);
  await scan.press("Enter");
  await expect(page.getByTestId("pending-summary")).toBeVisible();
  const save = page.getByRole("button", { name: "Save and print label" });
  await expect(save).toBeInViewport({ ratio: 1 });

  // At the end of the page the panel is still at the top, with its save button showing.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(page.getByLabel("QR code on the item label")).toBeInViewport();

  // The page header stays at the top as well, with the panel under it, not behind it.
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toBeInViewport({ ratio: 1 });
  const header = await page.locator("main header").boundingBox();
  const panel = await page.getByTestId("receiving-panel").boundingBox();
  expect(header!.y).toBeLessThanOrEqual(1);
  expect(panel!.y).toBeGreaterThanOrEqual(header!.y + header!.height);
});

test("the default type can be deleted, and the boxes then have no carton", async ({ page }) => {
  await signInAsOwner(page);
  await openReceivingSettings(page);
  await page.getByRole("button", { name: "Delete E2E small" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("button", { name: "Delete E2E small" })).toHaveCount(0);
  await page.getByRole("button", { name: "Delete E2E carton" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("button", { name: "Delete E2E carton" })).toHaveCount(0);

  await page.goto("/receiving");
  const scan = page.getByLabel("QR code on the item label");
  await scan.fill(QR);
  await scan.press("Enter");
  await page.getByLabel("Weight (simulated scale)").fill("15");
  await expect(page.getByTestId("packing-summary")).toHaveCount(0);
});
