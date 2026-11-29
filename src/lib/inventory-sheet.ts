import { timeZone } from "@/lib/i18n/config";
import { groupByItem, totals, type InventoryRow } from "@/lib/inventory";

/** The words the sheet's header row and status column use, in the language of the screen. */
export interface ExcelWords {
  sheet: string;
  columns: {
    itemNumber: string;
    item: string;
    category: string;
    warehouse: string;
    barcode: string;
    weight: string;
    slaughter: string;
    expiry: string;
    /** Whole days until expiry, negative once expired. */
    daysLeft: string;
    entered: string;
    status: string;
  };
  /** The item summary on top of the sheet: its title, the box list's title, and two columns. */
  summary: { title: string; boxesTitle: string; boxes: string; total: string };
  status: { valid: string; soon: string; expired: string };
}

/**
 * "2026-10-22" as the Date Excel shows as that day. The Excel library counts in world time (UTC),
 * so the day is made at midnight UTC: a local midnight in Israel is still the day before in UTC,
 * and would show one day early.
 */
export function excelDay(iso: string): Date {
  const [year, month, date] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date));
}

/** A moment as the Date Excel shows as the factory's clock time then (see `excelDay`). */
export function excelFactoryTime(moment: string | Date): Date {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(moment))
      .map((part) => [part.type, Number(part.value)]),
  );
  return new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second),
  );
}

/** The column widths of the inventory sheet, in characters. */
export const SHEET_COLUMNS = [14, 32, 18, 20, 28, 10, 14, 14, 12, 14, 14].map((width) => ({
  width,
}));

/**
 * The inventory sheet: first each item with its number of boxes and their weight (as on the
 * screen), then every box. Weights are real numbers and dates are real dates, so the sheet can be
 * sorted and added up in Excel. The same sheet is downloaded from the screen and sent by email.
 */
export function inventorySheet(rows: readonly InventoryRow[], words: ExcelWords) {
  const c = words.columns;
  const header = [
    c.itemNumber,
    c.item,
    c.category,
    c.warehouse,
    c.barcode,
    c.weight,
    c.slaughter,
    c.expiry,
    c.daysLeft,
    c.entered,
    c.status,
  ].map((value) => ({
    value,
    fontWeight: "bold" as const,
    backgroundColor: "#f4ede0",
  }));
  const date = (iso: string | null) =>
    iso === null ? { value: "" } : { value: excelDay(iso), type: Date, format: "dd/mm/yyyy" };

  const bold = (value: string) => ({ value, fontWeight: "bold" as const });
  const heading = (value: string) => [{ value, fontWeight: "bold" as const, fontSize: 13 }];
  const kg = (value: number, total = false) => ({
    value,
    type: Number,
    format: "0.00",
    ...(total ? { fontWeight: "bold" as const } : {}),
  });
  const all = totals(rows);

  const summary = [
    heading(words.summary.title),
    [
      words.columns.itemNumber,
      words.columns.item,
      words.columns.category,
      words.summary.boxes,
      words.columns.weight,
    ].map((value) => ({ value, fontWeight: "bold" as const, backgroundColor: "#f4ede0" })),
    ...groupByItem(rows).map((group) => [
      { value: group.itemNumber },
      { value: group.itemName },
      { value: group.category },
      { value: group.sums.boxes, type: Number },
      kg(group.sums.kg),
    ]),
    [
      bold(words.summary.total),
      { value: "" },
      { value: "" },
      { value: all.boxes, type: Number, fontWeight: "bold" as const },
      kg(all.kg, true),
    ],
    [],
    heading(words.summary.boxesTitle),
  ];

  return [
    ...summary,
    header,
    ...rows.map((row) => [
      { value: row.itemNumber },
      { value: row.itemName },
      { value: row.category },
      { value: row.warehouseName },
      { value: row.barcode },
      { value: row.weightKg, type: Number, format: "0.00" },
      date(row.slaughterDate),
      date(row.expiryDate),
      { value: row.daysLeft, type: Number, format: "0" },
      date(row.enteredDate),
      {
        value: words.status[row.status],
        textColor:
          row.status === "expired" ? "#b3261e" : row.status === "soon" ? "#a8620a" : undefined,
      },
    ]),
  ];
}
