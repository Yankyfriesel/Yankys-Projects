import { expect, test, type Page } from "@playwright/test";
import { signInAsOwner } from "./helpers";

test.describe.configure({ mode: "serial" });

const A = "SCH-100";
const B = "SCH-200";
const C = "SCH-300";

/** Orders arrive the way Priority sends them, through the address in the settings. */
async function sendOrders(page: Page) {
  await page.goto("/settings");
  await page.getByTestId("shipping-toggle").click();
  const url = await page.getByTestId("shipping-url").inputValue();
  const customers = [
    [A, "North Market", "Haifa"],
    [B, "South Market", "Eilat"],
    [C, "East Market", "Tiberias"],
  ];
  for (const [ordname, cdes, city] of customers) {
    const sent = await page.request.post(url, {
      data: { ordname, cdes, city, address: "1 Main St", phone: "04-1234567", labels: 2 },
    });
    expect(sent.status()).toBe(200);
  }
}

const add = (page: Page, order: string) =>
  page.getByRole("button", { name: `Add order ${order}`, exact: true }).click();

const stopNumbers = (page: Page) =>
  page.getByTestId("schedule-stop").locator(".font-mono").allTextContents();

/** Holds a line by its six dots and drops it at the place of another line. */
async function dragStop(page: Page, order: string, onto: string) {
  const stop = (name: string) => page.getByTestId("schedule-stop").filter({ hasText: name });
  const from = (await stop(order).getByTestId("schedule-drag").boundingBox())!;
  const to = (await stop(onto).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}

/** Prints an order's labels, so the driver's list knows how many boxes or pallets it has. */
async function printLabels(page: Page, order: string, unit: "box" | "pallet", count: number) {
  await page.goto("/shipping-labels");
  await page
    .getByTestId("shipping-order")
    .filter({ hasText: order })
    .getByTestId("shipping-print")
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByTestId(`shipping-unit-${unit}`).click();
  await dialog.getByTestId("shipping-count").fill(String(count));
  await dialog.getByTestId("shipping-do-print").click();
  await expect(page.locator("#label-print-root")).toBeAttached();
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(dialog).toBeHidden();
}

test("a schedule is built from the orders, in delivery order, and prints as one A4 list", async ({
  page,
}) => {
  await page.addInitScript(() => {
    window.print = () => {
      const w = window as unknown as { __rows: string[]; __title: string; __head: string };
      const sheet = document.querySelector("#report-print-root");
      if (!sheet) return;
      w.__rows = [...sheet.querySelectorAll("[data-testid=schedule-sheet-row]")].map(
        (row) => row.textContent ?? "",
      );
      w.__head = sheet.querySelector("thead")?.textContent ?? "";
      w.__title = document.title;
    };
  });
  await signInAsOwner(page);
  await sendOrders(page);
  await printLabels(page, C, "pallet", 2);
  await printLabels(page, A, "box", 7);

  await page.goto("/shipping-labels");
  await page.getByTestId("open-driver-schedule").click();
  await expect(page).toHaveURL(/\/shipping-labels\/schedule/);
  await page.getByTestId("schedule-new").click();

  // Nothing is saved without a driver and at least one order.
  await page.getByTestId("schedule-save").click();
  await expect(page.getByText("Type the driver's name.")).toBeVisible();
  await expect(page.getByText("Add at least one order.")).toBeVisible();

  await page.getByLabel("Date").fill("2026-12-01");
  await expect(page.getByTestId("schedule-weekday")).toHaveText("Tuesday");
  await page.getByLabel("Date").fill("2026-12-02");
  await expect(page.getByTestId("schedule-weekday")).toHaveText("Wednesday");
  await page.getByLabel("Date").fill("2026-12-01");
  await page.getByLabel("Driver").fill("Dana");
  await add(page, A);
  await add(page, B);
  await add(page, C);
  expect(await stopNumbers(page)).toEqual([A, B, C]);

  // The last delivery becomes the first; one is taken off.
  await dragStop(page, C, A);
  await expect.poll(() => stopNumbers(page)).toEqual([C, A, B]);
  await page.getByRole("button", { name: `Take order ${B} off the schedule` }).click();
  expect(await stopNumbers(page)).toEqual([C, A]);

  // Each delivery has its own note.
  await page.getByLabel(`Note for order ${C}`).fill("Ring at the back door");

  // The list is shown first; nothing prints until it is asked for.
  await page.getByTestId("schedule-save-print").click();
  const preview = page.getByTestId("schedule-preview");
  await expect(preview).toContainText("Tuesday");
  await expect(preview).toContainText("East Market");
  await expect(preview).toContainText("2 pallets");
  await expect(preview).toContainText("Ring at the back door");
  await expect(preview.getByTestId("schedule-sheet-row").first()).toContainText(C);
  expect(await page.evaluate(() => (window as unknown as { __rows?: string[] }).__rows)).toBe(
    undefined,
  );
  await page.getByTestId("schedule-print-now").click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __rows?: string[] }).__rows?.length))
    .toBe(2);
  const rows = await page.evaluate(() => (window as unknown as { __rows: string[] }).__rows);
  expect(rows[0]).toContain(C);
  expect(rows[0]).toContain("East Market");
  expect(rows[0]).toContain("2 pallets");
  expect(rows[0]).toContain("Ring at the back door");
  expect(rows[1]).toContain(A);
  expect(rows[1]).toContain("7 boxes");
  expect(rows[1]).not.toContain("Ring at the back door");
  const head = await page.evaluate(() => (window as unknown as { __head: string }).__head);
  expect(head).toContain("Qty");
  expect(head).not.toContain("Signature");
  expect(await page.evaluate(() => (window as unknown as { __title: string }).__title)).toContain(
    "Dana 2026-12-01",
  );

  // The sheet is the whole page, across A4.
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString("latin1");
  expect(pdf).toMatch(/\/MediaBox\s*\[\s*0 0 841\.\d+ 59\d/);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(preview).toBeHidden();

  const row = page.getByTestId("schedule-row").filter({ hasText: "Dana" });
  await expect(row).toContainText("2 deliveries");
});

test("a saved schedule keeps its order, can be changed, and can be deleted", async ({ page }) => {
  await signInAsOwner(page);
  await page.goto("/shipping-labels/schedule");
  const row = page.getByTestId("schedule-row").filter({ hasText: "Dana" });
  await row.getByTestId("schedule-edit").click();
  await expect.poll(() => stopNumbers(page)).toEqual([C, A]);
  await expect(page.getByLabel(`Note for order ${C}`)).toHaveValue("Ring at the back door");

  await add(page, B);
  await page.getByTestId("schedule-save").click();
  await expect(row).toContainText("3 deliveries");

  // An order on a schedule says it will move, and saving moves it: it is never on both.
  await page.getByTestId("schedule-new").click();
  await expect(page.getByTestId("schedule-available").filter({ hasText: A })).toContainText(
    "Moves here from Dana's schedule",
  );
  await page.getByLabel("Driver").fill("Noa");
  await add(page, A);
  await page.getByTestId("schedule-save").click();
  await expect(page.getByText("1 order was moved from another schedule")).toBeVisible();
  const other = page.getByTestId("schedule-row").filter({ hasText: "Noa" });
  await expect(other).toContainText("1 delivery");
  await expect(row).toContainText("2 deliveries");

  await row.getByTestId("schedule-edit").click();
  await expect.poll(() => stopNumbers(page)).toEqual([C, B]);
  await page.getByRole("button", { name: "Cancel" }).click();

  for (const schedule of [row, other]) {
    await schedule.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(schedule).toHaveCount(0);
  }

  // The orders are still there.
  await page.goto("/shipping-labels");
  await expect(page.getByTestId("shipping-order").filter({ hasText: A })).toHaveCount(1);
});
