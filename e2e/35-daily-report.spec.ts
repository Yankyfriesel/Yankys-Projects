import { expect, test } from "@playwright/test";
import { openReceivingSettings, signInAsOwner } from "./helpers";

test("the daily inventory email's addresses are saved in the settings, and can be cleared", async ({
  page,
}) => {
  await signInAsOwner(page);
  await openReceivingSettings(page);
  const card = page.getByTestId("daily-report");
  await expect(card).toContainText("Daily inventory email");
  // The test server has no email account: the card says so, and nothing can be sent now.
  await expect(card).toContainText("no email account to send from");

  const to = card.getByLabel("Send to");
  await to.fill("not an address");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("does not look like an email address")).toBeVisible();

  await to.fill("Owner@Example.com, second@example.com");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The report is sent every night at 00:00.")).toBeVisible();
  await expect(to).toHaveValue("owner@example.com\nsecond@example.com");
  await expect(card.getByRole("button", { name: "Send now" })).toBeDisabled();

  await openReceivingSettings(page);
  await expect(page.getByTestId("daily-report").getByLabel("Send to")).toHaveValue(
    "owner@example.com\nsecond@example.com",
  );

  await page.getByTestId("daily-report").getByLabel("Send to").fill("");
  await page.getByTestId("daily-report").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("The daily report will not be sent.")).toBeVisible();
});
