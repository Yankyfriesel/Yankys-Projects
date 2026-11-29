import { expect, test, type Page } from "@playwright/test";
import { USER_NEW_PASSWORD } from "./constants";
import { signIn } from "./helpers";

const EMAIL = "pia.printer@e2e.test";

async function changePassword(page: Page, from: string, to: string) {
  await page.goto("/change-password");
  await page.locator("#currentPassword").fill(from);
  await page.locator("#newPassword").fill(to);
  await page.locator("#confirmPassword").fill(to);
  await page.locator("form button[type=submit]").click();
  await expect(page).not.toHaveURL(/change-password/);
}

test("a person can choose any password, even a very short one", async ({ page }) => {
  await signIn(page, EMAIL, USER_NEW_PASSWORD);
  await expect(page).toHaveURL(/\/catalog/);
  await changePassword(page, USER_NEW_PASSWORD, "1");

  await page.context().clearCookies();
  await signIn(page, EMAIL, "1");
  await expect(page).toHaveURL(/\/catalog/);

  // Back to the password the other tests use.
  await changePassword(page, "1", USER_NEW_PASSWORD);
});
