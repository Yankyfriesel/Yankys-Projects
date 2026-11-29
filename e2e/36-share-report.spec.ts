import { expect, test } from "@playwright/test";
import { signInAsOwner } from "./helpers";

test("the inventory report can be sent by email or on WhatsApp from the screen", async ({
  page,
}) => {
  // WhatsApp is not opened for real: the address it would open is kept to look at.
  await page.addInitScript(() => {
    const w = window as unknown as { __opened: string[] };
    w.__opened = [];
    window.open = (url?: string | URL) => {
      w.__opened.push(String(url));
      return null;
    };
  });
  await signInAsOwner(page);
  await page.goto("/inventory");
  await page.getByTestId("share-inventory").click();
  const dialog = page.getByTestId("share-dialog");
  await expect(dialog).toContainText("Send the report");
  await expect(dialog).toContainText(/\d+ boxes\./);

  // The test server has no email account, so the email is refused with a word why.
  await dialog.getByLabel("Email address").fill("not an address");
  await dialog.getByRole("button", { name: "Send by email" }).click();
  await expect(dialog.getByRole("alert")).toContainText("does not look like an email address");
  await dialog.getByLabel("Email address").fill("office@example.com");
  await dialog.getByRole("button", { name: "Send by email" }).click();
  await expect(dialog.getByRole("alert")).toContainText("no email account to send from");

  // On a computer the PDF is downloaded and a WhatsApp chat with the number is opened.
  await dialog.getByLabel("Phone number (optional)").fill("050-123 4567");
  const whatsapp = dialog.getByTestId("share-whatsapp");
  await expect(whatsapp).toHaveText("Send on WhatsApp");
  const download = page.waitForEvent("download");
  await whatsapp.click();
  expect((await download).suggestedFilename()).toMatch(/^inventory-\d{4}-\d{2}-\d{2}\.pdf$/);
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened);
  expect(opened[0]).toMatch(/^https:\/\/wa\.me\/972501234567\?text=/);
  // The window stays, saying to drag the file into the chat: WhatsApp got only the words.
  await expect(dialog.getByTestId("share-drag")).toContainText(/inventory-.*\.pdf was downloaded/);
  await expect(dialog.getByTestId("share-drag")).toContainText("Drag the file");

  // The Excel file can be sent instead.
  await dialog.getByRole("radio", { name: "Excel" }).click();
  await expect(dialog.getByRole("radio", { name: "Excel" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(whatsapp).toHaveText("Send on WhatsApp");
  const sheet = page.waitForEvent("download");
  await whatsapp.click();
  expect((await sheet).suggestedFilename()).toMatch(/^inventory-\d{4}-\d{2}-\d{2}\.xlsx$/);
});
