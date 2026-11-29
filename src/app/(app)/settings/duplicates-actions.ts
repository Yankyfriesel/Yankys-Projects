"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import writeExcelFile from "write-excel-file/node";
import { formatDateTime, todayIso } from "@/lib/i18n/format";
import { db } from "@/server/db";
import { assertPermission, PermissionError } from "@/server/permissions";
import {
  boxesToCheck,
  checkDuplicates,
  getDuplicateCheck,
  removeDuplicates,
  sendMissingBoxes,
} from "@/server/priority/duplicates";
import { PriorityError } from "@/server/priority/types";
import { appSecret } from "@/server/settings/secret";

export type DuplicatesError =
  | "NOT_ALLOWED"
  | "NOT_LIVE"
  | "PAUSED"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "WRITE_NOT_OPEN"
  | "GENERIC";

function why(error: unknown, what: string): { ok: false; error: DuplicatesError } {
  if (error instanceof PermissionError) return { ok: false, error: "NOT_ALLOWED" };
  if (error instanceof PriorityError) {
    if (error.code === "WRITE_NOT_OPEN") return { ok: false, error: "WRITE_NOT_OPEN" };
    if (process.env.PRIORITY_MODE !== "live") return { ok: false, error: "NOT_LIVE" };
    if (error.reason === "PAUSED") return { ok: false, error: "PAUSED" };
    if (error.reason === "RATE_LIMITED") return { ok: false, error: "RATE_LIMITED" };
    if (error.code === "UNAVAILABLE") return { ok: false, error: "UNAVAILABLE" };
  }
  console.error(`[settings] ${what} failed`, error);
  return { ok: false, error: "GENERIC" };
}

/**
 * Reads Priority to find the boxes that went into their document more than once. Deletes
 * nothing. One read per receipt document. Needs "settings.priority.edit".
 */
export async function checkDuplicatesAction(): Promise<
  | { ok: true; found: number; documents: number; missing: number }
  | { ok: false; error: DuplicatesError }
> {
  try {
    const access = await assertPermission("settings.priority.edit");
    const check = await checkDuplicates(db, appSecret, access.actor);
    revalidatePath("/settings");
    return {
      ok: true,
      found: check.found.length,
      documents: check.documents,
      missing: check.missing?.length ?? 0,
    };
  } catch (error) {
    return why(error, "checking the duplicates in Priority");
  }
}

/**
 * Deletes from Priority the extra copies the last check found (one copy of each box stays).
 * The owner only.
 */
export async function removeDuplicatesAction(): Promise<
  { ok: true; removed: number; boxes: number } | { ok: false; error: DuplicatesError }
> {
  try {
    const access = await assertPermission("settings.priority.edit");
    if (!access.isOwner) return { ok: false, error: "NOT_ALLOWED" };
    const done = await removeDuplicates(db, appSecret, access.actor);
    revalidatePath("/settings");
    return { ok: true, ...done };
  } catch (error) {
    return why(error, "deleting the duplicates in Priority");
  }
}

/**
 * Sends again the boxes the last check found missing in Priority (each send asks Priority
 * first, so none goes in twice). Needs "settings.priority.edit".
 */
export async function sendMissingAction(): Promise<
  { ok: true; count: number } | { ok: false; error: DuplicatesError }
> {
  try {
    const access = await assertPermission("settings.priority.edit");
    const count = await sendMissingBoxes(db, access.actor);
    revalidatePath("/settings");
    return { ok: true, count };
  } catch (error) {
    return why(error, "sending the missing boxes");
  }
}

/**
 * The Excel list of every box received here: its document, and what the last check found of it
 * in Priority (how many receipt lines, and whether it is in stock). Asks Priority nothing.
 * Needs "settings.priority.edit".
 */
export async function duplicatesExcelAction(): Promise<
  { ok: true; filename: string; base64: string } | { ok: false; error: DuplicatesError }
> {
  try {
    await assertPermission("settings.priority.edit");
    const t = await getTranslations("settings.priority.duplicates.excel");
    const [rows, check] = await Promise.all([boxesToCheck(db), getDuplicateCheck(db)]);
    const removed = new Set(
      (check?.found ?? []).filter((box) => box.removed).map((box) => box.barcode),
    );
    const bold = (value: string) => ({ value, fontWeight: "bold" as const });
    const sheet = [
      [
        bold(t("barcode")),
        bold(t("item")),
        bold(t("name")),
        bold(t("weight")),
        bold(t("document")),
        bold(t("received")),
        bold(t("status")),
        bold(t("copies")),
        bold(t("inStock")),
      ],
      ...rows.map((row) => {
        const seen = check?.perBox?.[row.barcode];
        const lines = seen ? (removed.has(row.barcode) ? 1 : seen.lines) : null;
        return [
          { value: row.barcode },
          { value: row.itemNumber },
          { value: row.itemName },
          { value: row.weightKg, type: Number, format: "0.00" },
          { value: row.docno },
          { value: formatDateTime(row.receivedAt) },
          { value: t(`statuses.${row.status}`) },
          lines === null ? { value: t("notChecked") } : { value: lines, type: Number, format: "0" },
          { value: seen ? t(seen.inStock ? "yes" : "no") : t("notChecked") },
        ];
      }),
    ];
    const buffer = await writeExcelFile(sheet, {
      sheet: t("sheet"),
      rightToLeft: true,
      columns: [30, 14, 30, 10, 16, 18, 12, 14, 14].map((width) => ({ width })),
    }).toBuffer();
    return {
      ok: true,
      filename: `priority-duplicates-${todayIso(new Date())}.xlsx`,
      base64: Buffer.from(buffer).toString("base64"),
    };
  } catch (error) {
    return why(error, "making the duplicates list");
  }
}
