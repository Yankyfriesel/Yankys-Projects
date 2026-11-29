import { and, eq, ne, sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import writeExcelFile from "write-excel-file/node";
import messages from "../../../messages/he.json";
import { timeZone } from "@/lib/i18n/config";
import { todayIso } from "@/lib/i18n/format";
import { buildRows, sortRows, totals, type InventoryRow } from "@/lib/inventory";
import { SHEET_COLUMNS, inventorySheet, type ExcelWords } from "@/lib/inventory-sheet";
import { logFor, SYSTEM_ACTOR, type Actor } from "../activity-log";
import { alertDaysFor, getAlertSettings } from "../alerts";
import type { Db } from "../db/connection";
import { settings } from "../db/schema";
import { sendMail, type MailMessage } from "../mail";
import type { PriorityClient } from "../priority/types";
import { readSetting, writeSetting } from "../settings";
import { inventoryPdf, type PdfWords } from "./pdf";

/**
 * The daily inventory email: every box in stock, as an Excel file and a PDF, sent at midnight
 * (factory time) to the addresses kept in the settings. The files are the same report as the
 * inventory screen's exports, without any filter.
 */

const RECIPIENTS_KEY = "inventoryReport.recipients";
/** The factory day ("2026-11-26") the report was last sent for. */
const SENT_KEY = "inventoryReport.lastSent";
export const MAX_RECIPIENTS = 10;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

export class InventoryReportError extends Error {
  constructor(public readonly code: "INVALID_EMAIL" | "TOO_MANY" | "NO_RECIPIENTS" | "NOT_SENT") {
    super(code);
    this.name = "InventoryReportError";
  }
}

export async function getReportRecipients(db: Db): Promise<string[]> {
  const stored = (await readSetting<string[]>(db, RECIPIENTS_KEY))?.value;
  return Array.isArray(stored) ? stored.filter((a) => typeof a === "string") : [];
}

/** The addresses, typed with commas, spaces or new lines between them. Empty stops the email. */
export function parseRecipients(text: string): string[] {
  const list = [...new Set(text.split(/[\s,;]+/).map((a) => a.trim().toLowerCase()))].filter(
    Boolean,
  );
  if (list.some((address) => !EMAIL.test(address) || address.length > 200))
    throw new InventoryReportError("INVALID_EMAIL");
  if (list.length > MAX_RECIPIENTS) throw new InventoryReportError("TOO_MANY");
  return list;
}

export async function setReportRecipients(db: Db, text: string, actor: Actor): Promise<string[]> {
  const list = parseRecipients(text);
  const before = await getReportRecipients(db);
  await writeSetting(db, RECIPIENTS_KEY, list, actor.id);
  await logFor(
    actor,
    "settings.inventoryReportRecipients",
    { entityType: "settings", entityId: RECIPIENTS_KEY, details: { from: before, to: list } },
    db,
  );
  return list;
}

const t = createTranslator({ locale: "he", messages, namespace: "inventory" });

function words(now: Date, rows: readonly InventoryRow[]): PdfWords {
  const sums = totals(rows);
  const when = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(now)
    .replace(",", "");
  const excel: ExcelWords = {
    sheet: t("title"),
    columns: {
      itemNumber: t("columns.itemNumber"),
      item: t("columns.item"),
      category: t("columns.category"),
      warehouse: t("columns.warehouse"),
      barcode: t("columns.barcode"),
      weight: t("columns.weight"),
      slaughter: t("columns.slaughter"),
      expiry: t("columns.expiry"),
      daysLeft: t("columns.daysLeft"),
      entered: t("columns.entered"),
      status: t("columns.status"),
    },
    summary: {
      title: t("report.itemsTitle"),
      boxesTitle: t("report.boxesTitle"),
      boxes: t("report.boxes"),
      total: t("report.total"),
    },
    status: { valid: t("status.valid"), soon: t("status.soon"), expired: t("status.expired") },
  };
  return {
    ...excel,
    title: t("report.title"),
    date: t("report.date", { date: when }),
    count: t("daily.count", { boxes: sums.boxes, kg: sums.kg.toFixed(2) }),
    page: t.raw("daily.page") as string,
  };
}

/** Every box in stock now, as the inventory screen shows it. */
export async function stockRows(
  db: Db,
  priority: PriorityClient,
  now: Date,
): Promise<InventoryRow[]> {
  const [boxes, items, warehouses] = await Promise.all([
    priority.getStockBoxes(),
    priority.getItems(),
    priority.getWarehouses(),
  ]);
  const alerts = await getAlertSettings(db);
  return sortRows(
    buildRows(boxes, items, warehouses, todayIso(now), (category) =>
      alertDaysFor(alerts, category),
    ),
  );
}

export type Attachment = NonNullable<MailMessage["attachments"]>[number];

/**
 * The report's two files, in Hebrew: the Excel sheet and the PDF. `note` is an extra line in the
 * PDF (that the list is filtered).
 */
export async function inventoryFiles(
  rows: readonly InventoryRow[],
  now: Date,
  note?: string,
): Promise<{ excel: Attachment; pdf: Attachment }> {
  const w = words(now, rows);
  const day = todayIso(now);
  const [excel, pdf] = await Promise.all([
    writeExcelFile(inventorySheet(rows, w), {
      sheet: w.sheet,
      rightToLeft: true,
      columns: SHEET_COLUMNS,
    }).toBuffer(),
    inventoryPdf(rows, w, note),
  ]);
  return {
    excel: {
      filename: `inventory-${day}.xlsx`,
      content: excel,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
    pdf: { filename: `inventory-${day}.pdf`, content: pdf, contentType: "application/pdf" },
  };
}

/** The email with both files, for the given addresses. */
export async function inventoryReportEmail(
  rows: readonly InventoryRow[],
  to: string[],
  now: Date,
): Promise<MailMessage> {
  const w = words(now, rows);
  const day = todayIso(now);
  const { excel, pdf } = await inventoryFiles(rows, now);
  const text = [t("daily.greeting"), w.date, w.count, t("daily.files")].join("\n");
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif">${[
    t("daily.greeting"),
    w.date,
    `<b>${w.count}</b>`,
    t("daily.files"),
  ]
    .map((line) => `<p>${line}</p>`)
    .join("")}</div>`;
  return {
    to: to.join(", "),
    subject: t("daily.subject", { date: day.split("-").reverse().join("/") }),
    text,
    html,
    attachments: [excel, pdf],
  };
}

/**
 * Builds the report from the stock now and emails it to everyone in the settings, writing it to
 * the activity log. Throws NO_RECIPIENTS when nobody is set, NOT_SENT when the mail did not go.
 */
export async function sendInventoryReport(
  db: Db,
  priority: PriorityClient,
  now: Date,
  actor: Actor = SYSTEM_ACTOR,
  send: (message: MailMessage) => Promise<boolean> = sendMail,
): Promise<{ to: string[]; boxes: number }> {
  const to = await getReportRecipients(db);
  if (to.length === 0) throw new InventoryReportError("NO_RECIPIENTS");
  const rows = await stockRows(db, priority, now);
  const sent = await send(await inventoryReportEmail(rows, to, now));
  if (!sent) throw new InventoryReportError("NOT_SENT");
  await logFor(
    actor,
    "inventory.reportEmailed",
    { entityType: "settings", entityId: RECIPIENTS_KEY, details: { to, boxes: rows.length } },
    db,
  );
  return { to, boxes: rows.length };
}

/** The hour of the day in the factory (0-23). */
export function factoryHour(now: Date): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" })
      .format(now)
      .slice(0, 2),
  );
}

/** Until this hour a report missed at midnight (the server was restarting) is still sent. */
const LATEST_HOUR = 6;

/**
 * Takes today's report for this process, so two processes never both send it: true only for the
 * one that moved the "last sent" day to today.
 */
async function claimToday(db: Db, day: string): Promise<boolean> {
  await db
    .insert(settings)
    .values({ key: SENT_KEY, value: "", updatedBy: null })
    .onConflictDoNothing({ target: settings.key });
  const claimed = await db
    .update(settings)
    .set({ value: day, updatedAt: new Date() })
    .where(and(eq(settings.key, SENT_KEY), ne(settings.value, sql`${JSON.stringify(day)}::jsonb`)))
    .returning({ key: settings.key });
  return claimed.length > 0;
}

/**
 * One check of the timer: between midnight and 06:00 factory time, sends today's report once.
 * When it fails (Priority or the mail server did not answer), the day is given back so a later
 * check tries again. Returns what happened, for the log and the tests.
 */
export async function runDailyReport(
  db: Db,
  priority: PriorityClient,
  now: Date,
  send?: (message: MailMessage) => Promise<boolean>,
): Promise<"not-time" | "already-sent" | "no-recipients" | "sent" | "failed"> {
  if (factoryHour(now) >= LATEST_HOUR) return "not-time";
  const day = todayIso(now);
  if ((await getReportRecipients(db)).length === 0) return "no-recipients";
  if (!(await claimToday(db, day))) return "already-sent";
  try {
    await sendInventoryReport(db, priority, now, SYSTEM_ACTOR, send);
    return "sent";
  } catch (error) {
    await writeSetting(db, SENT_KEY, "", null);
    console.error("[inventory-report] the daily email failed", error);
    return "failed";
  }
}

const STARTED = Symbol.for("northfield.inventoryReport");
const EVERY_MS = 60_000;
/** After a failure, wait this long before trying again. */
const RETRY_MS = 10 * 60_000;

/** Checks every minute whether the daily report is due. Started once per process. */
export function startInventoryReportTimer(db: Db, priority: () => PriorityClient): void {
  const registry = globalThis as unknown as Record<symbol, boolean>;
  if (registry[STARTED]) return;
  registry[STARTED] = true;
  let running = false;
  let waitUntil = 0;
  const timer = setInterval(async () => {
    if (running || Date.now() < waitUntil) return;
    running = true;
    try {
      const result = await runDailyReport(db, priority(), new Date());
      if (result === "sent") console.log("[inventory-report] the daily email was sent");
      if (result === "failed") waitUntil = Date.now() + RETRY_MS;
    } catch (error) {
      console.error("[inventory-report] the timer failed", error);
      waitUntil = Date.now() + RETRY_MS;
    } finally {
      running = false;
    }
  }, EVERY_MS);
  timer.unref();
}
