"use server";

import { z } from "zod";
import { db } from "@/server/db";
import { InventoryReportError } from "@/server/inventory-report";
import { assertPermission, PermissionError } from "@/server/permissions";
import { getPriorityClient, PriorityError } from "@/server/priority";
import { ReceivingError } from "@/server/receiving";
import { emailReport, reportFiles, ShareReportError, type ReportKind } from "@/server/share-report";

export type ShareErrorCode =
  | "INVALID_EMAIL"
  | "TOO_MANY"
  | "NO_RECIPIENTS"
  | "NOT_SENT"
  | "NO_MAIL"
  | "EMPTY"
  | "UNAVAILABLE"
  | "NOT_ALLOWED"
  | "GENERIC";

/** Who may send each report: the inventory with the inventory export, the vendor list with it. */
const PERMISSION = {
  inventory: "inventory.export",
  vendor: "vendor.todayList",
} as const;

const request = z.object({
  kind: z.enum(["inventory", "vendor"]),
  barcodes: z.array(z.string().min(1).max(60)).max(20_000).nullable(),
});

function failure(error: unknown): { ok: false; error: ShareErrorCode } {
  if (error instanceof PermissionError) return { ok: false, error: "NOT_ALLOWED" };
  if (error instanceof InventoryReportError) return { ok: false, error: error.code };
  if (error instanceof ShareReportError) return { ok: false, error: error.code };
  if (error instanceof z.ZodError) return { ok: false, error: "GENERIC" };
  if (
    (error instanceof PriorityError && error.code === "UNAVAILABLE") ||
    error instanceof ReceivingError
  )
    return { ok: false, error: "UNAVAILABLE" };
  console.error("[share-report] failed", error);
  return { ok: false, error: "GENERIC" };
}

/** Emails a report, with its Excel file and PDF, to the addresses typed. */
export async function emailReportAction(input: {
  kind: ReportKind;
  barcodes: string[] | null;
  to: string;
}): Promise<{ ok: true; to: string[]; boxes: number } | { ok: false; error: ShareErrorCode }> {
  try {
    const { kind, barcodes } = request.parse(input);
    const access = await assertPermission(PERMISSION[kind]);
    const to = z.string().max(3000).parse(input.to);
    const result = await emailReport(db, getPriorityClient(), { kind, barcodes, to }, access.actor);
    return { ok: true, ...result };
  } catch (error) {
    return failure(error);
  }
}

/**
 * One of the report's files, the PDF or the Excel sheet, to share on WhatsApp (as base64, with
 * its file name and type).
 */
export async function reportFileAction(input: {
  kind: ReportKind;
  barcodes: string[] | null;
  format: "pdf" | "excel";
}): Promise<
  | { ok: true; filename: string; contentType: string; base64: string }
  | { ok: false; error: ShareErrorCode }
> {
  try {
    const { kind, barcodes } = request.parse(input);
    const format = z.enum(["pdf", "excel"]).parse(input.format);
    await assertPermission(PERMISSION[kind]);
    const files = await reportFiles(db, getPriorityClient(), kind, barcodes, new Date());
    const file = files[format];
    return {
      ok: true,
      filename: file.filename,
      contentType: file.contentType,
      base64: Buffer.from(file.content).toString("base64"),
    };
  } catch (error) {
    return failure(error);
  }
}
