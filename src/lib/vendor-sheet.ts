import { excelDay, excelFactoryTime } from "@/lib/inventory-sheet";
import { daysBetween } from "@/server/priority/summary";

/** A vendor box received since 21:00, as the vendor screen lists it. */
export interface VendorRow {
  barcode: string;
  itemNumber: string;
  itemName: string;
  weightKg: number;
  /** YYYY-MM-DD */
  slaughterDate: string;
  /** YYYY-MM-DD */
  expiryDate: string;
  receivedAt: string;
  receivedBy: string;
  sent: "sent" | "pending" | "failed";
}

/** The vendor list's column headings, in the language of the screen. */
export interface VendorWords {
  sheet: string;
  columns: {
    itemNumber: string;
    item: string;
    barcode: string;
    weight: string;
    slaughter: string;
    expiry: string;
    daysLeft: string;
    received: string;
  };
}

/** The column widths of the vendor sheet, in characters. */
export const VENDOR_COLUMNS = [14, 32, 34, 10, 14, 14, 12, 18].map((width) => ({ width }));

/**
 * The vendor boxes as an Excel sheet: a header row, then a row per box, with real numbers and
 * dates. The same sheet is downloaded from the screen and sent by email.
 */
export function vendorSheet(rows: readonly VendorRow[], words: VendorWords, today: string) {
  const c = words.columns;
  const header = [
    c.itemNumber,
    c.item,
    c.barcode,
    c.weight,
    c.slaughter,
    c.expiry,
    c.daysLeft,
    c.received,
  ].map((value) => ({ value, fontWeight: "bold" as const, backgroundColor: "#f4ede0" }));
  const date = (iso: string) => ({ value: excelDay(iso), type: Date, format: "dd/mm/yyyy" });
  return [
    header,
    ...rows.map((row) => [
      { value: row.itemNumber },
      { value: row.itemName },
      { value: row.barcode },
      { value: row.weightKg, type: Number, format: "0.00" },
      date(row.slaughterDate),
      date(row.expiryDate),
      { value: daysBetween(today, row.expiryDate), type: Number, format: "0" },
      { value: excelFactoryTime(row.receivedAt), type: Date, format: "dd/mm/yyyy hh:mm" },
    ]),
  ];
}
