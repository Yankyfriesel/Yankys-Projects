import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { USER_NEW_PASSWORD } from "./constants";
import { ensureEnglish, signIn, signInAsOwner } from "./helpers";

test.describe.configure({ mode: "serial" });

interface SeedItem {
  partname: string;
  partdes: string;
  familydes: string;
  expiredays: number;
}

const seed: SeedItem[] = JSON.parse(readFileSync("db/seed/priority/items.json", "utf8"));
const FIRST = seed.find((i) => i.partname === "N2015D-S")!; // shelf life 12 days
const SECOND = seed.find((i) => i.partname !== FIRST.partname && i.partdes !== FIRST.partdes)!;
const STARTER_LAYOUT = "תווית פריט"; // 100 x 60 mm, the one the system starts with

/** The window asked to print is replaced by a counter, so the page can be looked at while "printing". */
async function stubPrint(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __printed: number };
    w.__printed = 0;
    window.print = () => {
      w.__printed += 1;
    };
  });
}

const printed = (page: Page) =>
  page.evaluate(() => (window as unknown as { __printed: number }).__printed);

/** dd/mm/yyyy of a day plus a shelf life, as the label shows the expiry. */
function expiry(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getUTCDate())}/${two(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
}

/** Starts choosing items, picks them, and opens the window that prints them together. */
async function openBatch(page: Page, names: string[], { separate = true } = {}) {
  await page.goto("/catalog");
  await page.getByRole("button", { name: "Print several items" }).click();
  for (const name of names) {
    await page.getByRole("button", { name: `Select ${name}`, exact: true }).click();
  }
  await expect(page.getByTestId("select-count")).toContainText(`${names.length} items selected`);
  await page.getByTestId("select-bar").getByRole("button", { name: "Print labels" }).click();
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "Print labels for several items" }),
  ).toBeVisible();
  if (separate) {
    await page.getByRole("dialog").getByRole("button", { name: "Separate for each item" }).click();
  }
}

const rowOf = (page: Page, item: SeedItem) =>
  page.getByRole("dialog").getByTestId("batch-row").filter({ hasText: item.partname });

async function fillRow(
  row: ReturnType<typeof rowOf>,
  { slaughter, certificate, copies }: { slaughter: string; certificate: string; copies?: string },
) {
  await row.getByLabel("Slaughter date").fill(slaughter);
  await row.getByLabel("Production certificate number").fill(certificate);
  const field = row.getByLabel("Copies");
  if (await field.isEnabled()) await field.fill(copies ?? "1");
}

async function chooseLayout(page: Page, name: string) {
  const option = page.getByRole("dialog").getByTestId("layout-option").filter({ hasText: name });
  await option.click();
  await expect(option).toHaveAttribute("data-chosen", "true");
}

test("several items print together, each with its own details, and an empty label between them", async ({
  page,
}) => {
  await stubPrint(page);
  await signInAsOwner(page);
  await openBatch(page, [FIRST.partdes, SECOND.partdes]);
  const dialog = page.getByRole("dialog");

  // One row for each item, in the order they were chosen.
  await expect(dialog.getByTestId("batch-row")).toHaveCount(2);
  await expect(dialog.getByTestId("batch-row").first()).toContainText(FIRST.partname);

  await chooseLayout(page, STARTER_LAYOUT);
  await fillRow(rowOf(page, FIRST), { slaughter: "2026-10-20", certificate: "0001", copies: "2" });
  await fillRow(rowOf(page, SECOND), { slaughter: "2026-10-22", certificate: "0002" });

  // Each row works out its own expiry date from its own slaughter date and shelf life.
  await expect(rowOf(page, FIRST).getByTestId("batch-expiry")).toHaveText(expiry("2026-10-20", 12));
  await expect(rowOf(page, SECOND).getByTestId("batch-expiry")).toHaveText(
    expiry("2026-10-22", SECOND.expiredays),
  );
  await expect(dialog.getByTestId("batch-summary")).toHaveText(
    "3 labels for 2 items, plus 1 empty label between the items",
  );

  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => printed(page)).toBe(1);

  // Item one twice, an empty label, then item two.
  const pages = page.locator("#label-print-root .label-copy");
  await expect(pages).toHaveCount(4);
  await expect(pages.nth(0)).toContainText(FIRST.partdes);
  await expect(pages.nth(0)).toContainText("AS26000001");
  await expect(pages.nth(0)).toContainText(expiry("2026-10-20", 12));
  await expect(pages.nth(1)).toContainText("AS26000001");
  await expect(pages.nth(2)).toHaveAttribute("data-blank", "true");
  await expect(pages.nth(2)).toHaveText("");
  await expect(pages.nth(2).locator("svg")).toHaveCount(0);
  await expect(pages.nth(3)).toContainText(SECOND.partdes);
  await expect(pages.nth(3)).toContainText("AS26000002");
  await expect(pages.nth(3)).not.toContainText("AS26000001");

  // The empty label is a page of its own, the size of the others.
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect((pdf.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length).toBe(4);

  // When the print window closes, the choice is over and the catalog is back to normal.
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("select-bar")).toBeHidden();
  await expect(page.getByRole("button", { name: "Print several items" })).toBeVisible();

  // Each item is in the activity log.
  await page.goto("/admin?tab=log&action=catalog.itemLabelPrinted");
  await expect(page.getByRole("row", { name: /Printed item labels/ }).first()).toContainText(
    "E2E Owner",
  );
});

test("nothing prints until the label type and every item's details are right", async ({ page }) => {
  await stubPrint(page);
  await signInAsOwner(page);
  await openBatch(page, [FIRST.partdes, SECOND.partdes]);
  const dialog = page.getByRole("dialog");

  // Nothing is chosen for you, and every item needs its own details.
  await expect(dialog.locator("[data-chosen=true]")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect(dialog.getByText("Choose the label type.")).toBeVisible();
  await expect(rowOf(page, FIRST).getByText("Enter the slaughter date.")).toBeVisible();
  await expect(rowOf(page, SECOND).getByText("Enter the slaughter date.")).toBeVisible();
  expect(await printed(page)).toBe(0);

  // The first item is right; the second still is not.
  await chooseLayout(page, STARTER_LAYOUT);
  await fillRow(rowOf(page, FIRST), { slaughter: "2026-10-20", certificate: "0001" });
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect(rowOf(page, FIRST).getByRole("alert")).toHaveCount(0);
  await expect(rowOf(page, SECOND).getByText("Enter the slaughter date.")).toBeVisible();
  expect(await printed(page)).toBe(0);

  // An item taken out leaves one: no empty label is needed, and it prints.
  await dialog.getByRole("button", { name: `Take ${SECOND.partdes} out of this print` }).click();
  await expect(dialog.getByTestId("batch-row")).toHaveCount(1);
  await expect(dialog.getByTestId("batch-summary")).toHaveText("1 label for 1 item");
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => printed(page)).toBe(1);
  const pages = page.locator("#label-print-root .label-copy");
  await expect(pages).toHaveCount(1);
  await expect(pages.first()).not.toHaveAttribute("data-blank", "true");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
});

test("someone who may only print gets one copy of each item, and the server holds them to it", async ({
  page,
}) => {
  await stubPrint(page);
  await signIn(page, "pia.printer@e2e.test", USER_NEW_PASSWORD);
  await expect(page).toHaveURL(/\/catalog/);
  await ensureEnglish(page);
  await openBatch(page, [FIRST.partdes, SECOND.partdes]);
  const dialog = page.getByRole("dialog");

  await chooseLayout(page, STARTER_LAYOUT);
  await fillRow(rowOf(page, FIRST), { slaughter: "2026-10-20", certificate: "0001" });
  await fillRow(rowOf(page, SECOND), { slaughter: "2026-10-22", certificate: "0002" });
  await expect(rowOf(page, FIRST).getByLabel("Copies")).toBeDisabled();
  await expect(rowOf(page, SECOND).getByLabel("Copies")).toBeDisabled();

  // Even if the page is tampered with, the server refuses more than one copy of an item.
  const copies = rowOf(page, SECOND).getByLabel("Copies");
  await copies.evaluate((input) => input.removeAttribute("disabled"));
  await copies.fill("3");
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect(dialog.getByText("You do not have permission for this.")).toBeVisible();
  expect(await printed(page)).toBe(0);

  // One copy of each goes through.
  await copies.fill("1");
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => printed(page)).toBe(1);
  await expect(page.locator("#label-print-root .label-copy")).toHaveCount(3); // two items and one empty label
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
});

test("the dates and certificate number can be typed once for all the items", async ({ page }) => {
  await stubPrint(page);
  await signInAsOwner(page);
  await openBatch(page, [FIRST.partdes, SECOND.partdes], { separate: false });
  const dialog = page.getByRole("dialog");
  const shared = dialog.getByTestId("batch-shared");

  // Same for all is the starting choice: the fields appear once, not in each row.
  await expect(rowOf(page, FIRST).getByLabel("Slaughter date")).toHaveCount(0);
  await chooseLayout(page, STARTER_LAYOUT);
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect(shared.getByText("Enter the slaughter date.")).toHaveCount(1);
  expect(await printed(page)).toBe(0);

  await shared.getByLabel("Slaughter date").fill("2026-10-20");
  await shared.getByLabel("Production certificate number").fill("0100");
  await rowOf(page, FIRST).getByLabel("Copies").fill("1");
  await rowOf(page, SECOND).getByLabel("Copies").fill("1");

  // One date, but each item still has its own shelf life.
  await expect(rowOf(page, FIRST).getByTestId("batch-expiry")).toHaveText(expiry("2026-10-20", 12));
  await expect(rowOf(page, SECOND).getByTestId("batch-expiry")).toHaveText(
    expiry("2026-10-20", SECOND.expiredays),
  );

  // Switching to separate keeps what was typed, in every row; a change stays in its own row.
  await dialog.getByRole("button", { name: "Separate for each item" }).click();
  await expect(shared).toHaveCount(0);
  await expect(rowOf(page, SECOND).getByLabel("Production certificate number")).toHaveValue("0100");
  await rowOf(page, SECOND).getByLabel("Production certificate number").fill("0200");
  await expect(rowOf(page, FIRST).getByLabel("Production certificate number")).toHaveValue("0100");

  // Back to the same for all: the first item's details apply to everything that prints.
  await dialog.getByRole("button", { name: "Same details for all" }).click();
  await expect(shared.getByLabel("Production certificate number")).toHaveValue("0100");
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => printed(page)).toBe(1);

  const pages = page.locator("#label-print-root .label-copy");
  await expect(pages).toHaveCount(3);
  await expect(pages.nth(0)).toContainText("AS26000100");
  await expect(pages.nth(2)).toContainText("AS26000100");
  await expect(pages.nth(2)).not.toContainText("AS26000200");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
});

test("one country of origin can go on all the items, and empty keeps each item's own", async ({
  page,
}) => {
  await stubPrint(page);
  await signInAsOwner(page);
  await openBatch(page, [FIRST.partdes, SECOND.partdes], { separate: false });
  const dialog = page.getByRole("dialog");
  const shared = dialog.getByTestId("batch-shared");
  // The basic item label has no place for the country; this one prints it.
  await chooseLayout(page, "תווית בשר 100×160 (על נייר מודפס)");
  await shared.getByLabel("Slaughter date").fill("2026-10-20");
  await shared.getByLabel("Production certificate number").fill("0100");
  await rowOf(page, FIRST).getByLabel("Copies").fill("1");
  await rowOf(page, SECOND).getByLabel("Copies").fill("1");

  // While the shared choice is "each its own", each item has its own; choosing one replaces them.
  await rowOf(page, FIRST).getByLabel("Country of origin").selectOption("פולין");
  await shared.getByLabel("Country of origin").selectOption("ישראל");
  await expect(rowOf(page, FIRST).getByLabel("Country of origin")).toHaveCount(0);
  await expect(rowOf(page, SECOND).getByLabel("Country of origin")).toHaveCount(0);

  // Back to each its own: the item's own country is back, unchanged.
  await shared.getByLabel("Country of origin").selectOption("");
  await expect(rowOf(page, FIRST).getByLabel("Country of origin")).toHaveValue("פולין");

  await shared.getByLabel("Country of origin").selectOption("ישראל");
  await dialog.getByRole("button", { name: "Print", exact: true }).click();
  await expect.poll(() => printed(page)).toBe(1);
  const pages = page.locator("#label-print-root .label-copy");
  await expect(pages).toHaveCount(3);
  await expect(pages.nth(0)).toContainText("ישראל");
  await expect(pages.nth(0)).not.toContainText("פולין");
  await expect(pages.nth(2)).toContainText("ישראל");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
});

test("items are chosen inside the category windows, moving between them, and printed from there", async ({
  page,
}) => {
  await signInAsOwner(page);
  await page.goto("/catalog");
  await page.getByRole("button", { name: "Print several items" }).click();
  const first = seed[0].familydes;
  const inFirst = seed.filter((i) => i.familydes === first);
  const second = seed.find((i) => i.familydes !== first)!.familydes;
  const inSecond = seed.filter((i) => i.familydes === second);

  await page
    .getByRole("group", { name: "Categories" })
    .getByRole("button", { name: new RegExp(`of ${first}$`) })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: `Select ${inFirst[0].partdes}`, exact: true }).click();
  await expect(dialog.getByTestId("category-chosen-count")).toContainText("1 item selected");

  // Another category without closing the window: the choice stays, and all of it is chosen.
  await dialog
    .getByTestId("category-switch")
    .getByRole("button", { name: second, exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", { name: `Items in the category: ${second}` }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Choose every item in the category" }).click();
  await expect(dialog.getByTestId("category-chosen-count")).toContainText(
    `${1 + inSecond.length} items selected`,
  );

  // Back on the page, each category card says how many of its items are chosen.
  await dialog.getByRole("button", { name: "Close window" }).click();
  await expect(page.getByTestId("category-picked")).toHaveCount(2);

  // And the chosen items print straight from a category window.
  await page
    .getByRole("group", { name: "Categories" })
    .getByRole("button", { name: new RegExp(`of ${first}$`) })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: "Print labels" }).click();
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "Print labels for several items" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog").getByTestId("batch-row")).toHaveCount(1 + inSecond.length);
});

test("someone who may only look at the catalog cannot choose items to print", async ({ page }) => {
  await signIn(page, "cleo@e2e.test", USER_NEW_PASSWORD);
  await expect(page).toHaveURL(/\/catalog/);
  await ensureEnglish(page);
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page.getByRole("button", { name: "Print several items" })).toHaveCount(0);
});
