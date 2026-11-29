import type { InventoryRow } from "@/lib/inventory";
import { SHEET_COLUMNS, inventorySheet, type ExcelWords } from "@/lib/inventory-sheet";

export type { ExcelWords };

/**
 * Writes the rows as an Excel file and offers it for saving (the sheet is built in
 * `inventorySheet`, shared with the daily email). The library is loaded only when the button is
 * pressed.
 */
export async function downloadInventoryExcel(
  rows: readonly InventoryRow[],
  words: ExcelWords,
  rightToLeft: boolean,
  fileName: string,
): Promise<void> {
  const { default: writeExcelFile } = await import("write-excel-file/browser");
  await writeExcelFile(inventorySheet(rows, words), {
    sheet: words.sheet,
    rightToLeft,
    columns: SHEET_COLUMNS,
  }).toFile(fileName);
}
