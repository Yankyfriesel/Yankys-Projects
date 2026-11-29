"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/server/db";
import {
  InventoryReportError,
  sendInventoryReport,
  setReportRecipients,
} from "@/server/inventory-report";
import { assertPermission, PermissionError } from "@/server/permissions";
import { getPriorityClient, PriorityError } from "@/server/priority";

export type ReportErrorCode =
  | "INVALID_EMAIL"
  | "TOO_MANY"
  | "NO_RECIPIENTS"
  | "NOT_SENT"
  | "UNAVAILABLE"
  | "NOT_ALLOWED"
  | "GENERIC";

function failure(error: unknown, what: string): { ok: false; error: ReportErrorCode } {
  if (error instanceof PermissionError) return { ok: false, error: "NOT_ALLOWED" };
  if (error instanceof InventoryReportError) return { ok: false, error: error.code };
  if (error instanceof z.ZodError) return { ok: false, error: "INVALID_EMAIL" };
  if (error instanceof PriorityError && error.code === "UNAVAILABLE")
    return { ok: false, error: "UNAVAILABLE" };
  console.error(`[settings] ${what} failed`, error);
  return { ok: false, error: "GENERIC" };
}

/** Saves who gets the daily inventory email (empty stops it). */
export async function saveReportRecipientsAction(
  text: string,
): Promise<{ ok: true; recipients: string[] } | { ok: false; error: ReportErrorCode }> {
  try {
    const access = await assertPermission("settings.categories.edit");
    const recipients = await setReportRecipients(
      db,
      z.string().max(3000).parse(text),
      access.actor,
    );
    revalidatePath("/settings");
    return { ok: true, recipients };
  } catch (error) {
    return failure(error, "saving the report addresses");
  }
}

/** Sends the inventory report now, to the saved addresses, to see that it arrives. */
export async function sendReportNowAction(): Promise<
  { ok: true; to: string[]; boxes: number } | { ok: false; error: ReportErrorCode }
> {
  try {
    const access = await assertPermission("settings.categories.edit");
    const result = await sendInventoryReport(db, getPriorityClient(), new Date(), access.actor);
    return { ok: true, ...result };
  } catch (error) {
    return failure(error, "sending the inventory report");
  }
}
