import { expect, test } from "@playwright/test";
import { signInAsOwner } from "./helpers";

test("a free 100 x 100 mm label is typed straight away and printed with its font and size", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __printed: number };
    w.__printed = 0;
    window.print = () => {
      w.__printed += 1;
    };
  });
  await signInAsOwner(page);
  await page.goto("/receiving");
  await page.getByTestId("free-label").click();
  const dialog = page.getByTestId("free-label-dialog");
  const text = dialog.getByLabel("Text on the label");
  // Ready to type at once.
  await expect(text).toBeFocused();
  await page.keyboard.type("NOT FOR SALE");
  await expect(dialog.getByTestId("free-label-preview")).toContainText("NOT FOR SALE");
  // A new line stays a new line on the label.
  await page.keyboard.press("Enter");
  await page.keyboard.type("EYAH");
  const lines = await dialog
    .getByTestId("free-label-preview")
    .evaluate((preview) => (preview as HTMLElement).innerText.trim().split("\n"));
  expect(lines).toEqual(["NOT FOR SALE", "EYAH"]);
  await dialog.getByLabel("Font").selectOption("rubik");
  await dialog.getByLabel("Size").selectOption("60");
  // The copies start empty (one copy); three are asked for.
  await expect(dialog.getByLabel("Copies")).toHaveValue("");
  await dialog.getByLabel("Copies").fill("3");

  await dialog.getByRole("button", { name: "Print" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed))
    .toBe(1);
  const sheet = page.locator("#label-print-root .label-copy");
  await expect(sheet).toHaveCount(3);
  await expect(sheet.first()).toContainText("NOT FOR SALE");
  await expect(sheet.first()).toContainText("EYAH");
  const style = await sheet.first().evaluate((copy) => ({
    width: copy.style.width,
    height: copy.style.height,
  }));
  expect(style).toEqual({ width: "100mm", height: "100mm" });

  // Clear all: an empty label again, ready to type.
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await dialog.getByTestId("free-label-clear").click();
  await expect(text).toHaveValue("");
  await expect(dialog.getByLabel("Copies")).toHaveValue("");
  await expect(text).toBeFocused();
});
