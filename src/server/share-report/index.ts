import { createTranslator } from "next-intl";
import writeExcelFile from "write-excel-file/node";
import messages from "../../../messages/he.json";
import { todayIso } from "@/lib/i18n/format";
import type { InventoryRow } from "@/lib/inventory";
import { VENDOR_COLUMNS, vendorSheet, type VendorRow, type VendorWords } from "@/lib/vendor-sheet";
import { logFor, type Actor } from "../activity-log";
import type { Db } from "../db/connection";
import {
  InventoryReportError,
  inventoryFiles,
  parseRecipients,
  stockRows,
  type Attachment,
} from "../inventory-report";
import { dmy, kg, tablePdf } from "../inventory-report/pdf";
import { mailConfigured, sendMail, type MailMessage } from "../mail";
import { daysBetween } from "../priority/summary";
import type { PriorityClient } from "../priority/types";
import { listTodayBoxes, readCatalog } from "../receiving";

/**
 * A report sent from a screen when needed: the inventory (as filtered there) or the vendor boxes
 * received since 21:00. The same Excel file and PDF go by email from here, or come back to the
 * screen as a PDF to share on WhatsApp. The files are always in Hebrew, like the daily email.
 */

export type ReportKind = "inventory" | "vendor";

export class ShareReportError extends Error {
  constructor(public readonly code: "EMPTY" | "NO_MAIL") {
    super(code);
    this.name = "ShareReportError";
  }
}

const t = createTranslator({ locale: "he", messages });

export interface ReportFiles {
  excel: Attachment;
  pdf: Attachment;
  boxes: number;
  /** "Inventory report" / "Vendor boxes received", for the email. */
  name: string;
}

/** The vendor boxes received since 21:00, with their item names. */
export async function vendorRows(
  db: Db,
  priority: PriorityClient,
  now: Date,
): Promise<VendorRow[]> {
  const catalog = await readCatalog(db, priority);
  const names = new Map(catalog.items.map((i) => [i.itemNumber, i.name]));
  return (await listTodayBoxes(db, "vendor", now)).map((box) => ({
    barcode: box.barcode,
    itemNumber: box.itemNumber,
    itemName: names.get(box.itemNumber) ?? box.itemNumber,
    weightKg: box.weightKg,
    slaughterDate: box.slaughterDate,
    expiryDate: box.expiryDate,
    receivedAt: box.receivedAt.toISOString(),
    receivedBy: box.receivedBy,
    sent: box.sent,
  }));
}

/** The vendor list's two files. */
export async function vendorFiles(
  rows: readonly VendorRow[],
  now: Date,
): Promise<{ excel: Attachment; pdf: Attachment }> {
  const today = todayIso(now);
  const words: VendorWords = {
    sheet: t("vendor.history.title"),
    columns: {
      itemNumber: t("vendor.history.columns.itemNumber"),
      item: t("vendor.history.columns.item"),
      barcode: t("vendor.history.columns.barcode"),
      weight: t("vendor.history.columns.weight"),
      slaughter: t("vendor.history.columns.slaughter"),
      expiry: t("vendor.history.columns.expiry"),
      daysLeft: t("vendor.history.columns.daysLeft"),
      received: t("vendor.history.columns.received"),
    },
  };
  const total = rows.reduce((sum, row) => sum + row.weightKg, 0);
  const time = (iso: string) =>
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Jerusalem",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .format(new Date(iso))
      .replace(",", "");
  const c = words.columns;
  const [excel, pdf] = await Promise.all([
    writeExcelFile(vendorSheet(rows, words, today), {
      sheet: words.sheet,
      rightToLeft: true,
      stickyRowsCount: 1,
      columns: VENDOR_COLUMNS,
    }).toBuffer(),
    tablePdf({
      title: words.sheet,
      lines: [
        t("inventory.report.date", { date: dmy(today) }),
        t("receiving.today.summary", { count: rows.length, weight: kg(total) }),
      ],
      tables: [
        {
          heading: words.sheet,
          columns: [
            { title: c.itemNumber, width: 70, value: (r: VendorRow) => r.itemNumber },
            { title: c.item, width: 196, value: (r: VendorRow) => r.itemName },
            { title: c.barcode, width: 170, value: (r: VendorRow) => r.barcode },
            { title: c.weight, width: 56, value: (r: VendorRow) => kg(r.weightKg) },
            { title: c.slaughter, width: 60, value: (r: VendorRow) => dmy(r.slaughterDate) },
            { title: c.expiry, width: 60, value: (r: VendorRow) => dmy(r.expiryDate) },
            {
              title: c.daysLeft,
              width: 54,
              value: (r: VendorRow) => String(daysBetween(today, r.expiryDate)),
            },
            { title: c.received, width: 80, value: (r: VendorRow) => time(r.receivedAt) },
          ],
          rows,
          totals: [t("inventory.report.total"), "", "", kg(total), "", "", "", ""],
        },
      ],
      page: t.raw("inventory.daily.page") as string,
    }),
  ]);
  return {
    excel: {
      filename: `vendor-${today}.xlsx`,
      content: excel,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
    pdf: { filename: `vendor-${today}.pdf`, content: pdf, contentType: "application/pdf" },
  };
}

/**
 * The report's files as they are now. For the inventory, `barcodes` are the boxes left on the
 * screen after its filters (null for all of them); boxes gone from stock since are left out.
 */
export async function reportFiles(
  db: Db,
  priority: PriorityClient,
  kind: ReportKind,
  barcodes: readonly string[] | null,
  now: Date,
): Promise<ReportFiles> {
  if (kind === "vendor") {
    const rows = await vendorRows(db, priority, now);
    if (rows.length === 0) throw new ShareReportError("EMPTY");
    return { ...(await vendorFiles(rows, now)), boxes: rows.length, name: t("share.mail.vendor") };
  }
  let rows: InventoryRow[] = await stockRows(db, priority, now);
  let note: string | undefined;
  if (barcodes) {
    const wanted = new Set(barcodes);
    rows = rows.filter((row) => wanted.has(row.barcode));
    if (rows.length === 0) throw new ShareReportError("EMPTY");
    note = t("inventory.report.filtered");
  }
  return {
    ...(await inventoryFiles(rows, now, note)),
    boxes: rows.length,
    name: t("share.mail.inventory"),
  };
}

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * Emails the report, with its Excel file and PDF, to the addresses typed (commas between them),
 * and writes it to the activity log. Throws INVALID_EMAIL / TOO_MANY / NO_RECIPIENTS for the
 * addresses, NO_MAIL when the system has no email account, EMPTY, and NOT_SENT.
 */
export async function emailReport(
  db: Db,
  priority: PriorityClient,
  request: { kind: ReportKind; barcodes: readonly string[] | null; to: string },
  actor: Actor,
  now: Date = new Date(),
  send: (message: MailMessage) => Promise<boolean> = sendMail,
): Promise<{ to: string[]; boxes: number }> {
  const to = parseRecipients(request.to);
  if (to.length === 0) throw new InventoryReportError("NO_RECIPIENTS");
  if (send === sendMail && !mailConfigured()) throw new ShareReportError("NO_MAIL");
  const files = await reportFiles(db, priority, request.kind, request.barcodes, now);
  const date = dmy(todayIso(now));
  const lines = [
    t("share.mail.greeting"),
    t("share.mail.attached", { name: files.name, date }),
    t("share.mail.sentBy", { name: actor.display }),
  ];
  const sent = await send({
    to: to.join(", "),
    subject: t("share.mail.subject", { name: files.name, date }),
    text: lines.join("\n"),
    html: `<div dir="rtl" style="font-family:Arial,sans-serif">${lines
      .map((line) => `<p>${escape(line)}</p>`)
      .join("")}</div>`,
    attachments: [files.excel, files.pdf],
  });
  if (!sent) throw new InventoryReportError("NOT_SENT");
  await logFor(
    actor,
    "inventory.reportShared",
    {
      entityType: "report",
      entityId: request.kind,
      details: { kind: request.kind, to, boxes: files.boxes, filtered: request.barcodes !== null },
    },
    db,
  );
  return { to, boxes: files.boxes };
}
