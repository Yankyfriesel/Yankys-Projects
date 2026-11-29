import { readFile } from "node:fs/promises";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { groupByItem, totals, type InventoryRow } from "@/lib/inventory";
import type { ExcelWords } from "@/lib/inventory-sheet";

/**
 * The inventory report as a PDF, made on the server (the daily email has no browser to print
 * with). Right to left like the screen: the summary by item first, then every box. Hebrew is
 * drawn with Noto Sans Hebrew (kept in ./fonts, free to use under the SIL Open Font License),
 * Latin letters and digits with Helvetica, which every PDF reader has.
 */

export interface PdfWords extends ExcelWords {
  title: string;
  /** "Date: 26/11/2026 00:00" */
  date: string;
  /** "77 boxes · 863.60 kg" */
  count: string;
  /** "Page {page} of {pages}" with {page} and {pages} to fill in. */
  page: string;
}

const FONTS_DIR = path.join(process.cwd(), "src", "server", "inventory-report", "fonts");

const PAGE = { width: 842, height: 595 }; // A4 landscape, in points
const MARGIN = 28;
const ROW = 13;
const SIZE = 7.5;
const HEADER_FILL = rgb(0xf4 / 255, 0xed / 255, 0xe0 / 255);
const LINE = rgb(0.85, 0.83, 0.8);
const INK = rgb(0.13, 0.12, 0.11);
const MUTED = rgb(0.42, 0.4, 0.37);
const RED = rgb(0xb3 / 255, 0x26 / 255, 0x1e / 255);
const AMBER = rgb(0xa8 / 255, 0x62 / 255, 0x0a / 255);

const HEBREW = /[֐-׿יִ-ﭏ]/;
const STRONG_LTR = /[A-Za-z0-9À-ɏ]/;
const MIRROR: Record<string, string> = {
  "(": ")",
  ")": "(",
  "[": "]",
  "]": "[",
  "<": ">",
  ">": "<",
};

/**
 * A line of text in a right-to-left paragraph, cut into pieces in the order they are drawn from
 * left to right: Hebrew pieces reversed (and their brackets turned), Latin and number pieces as
 * they are. Spaces and signs between two Latin or number pieces belong to them, else to the
 * Hebrew. Enough for names, item numbers, barcodes, weights and dates.
 */
export function visualRuns(text: string): { text: string; rtl: boolean }[] {
  const chars = [...text];
  const kind = chars.map((c) => (HEBREW.test(c) ? "R" : STRONG_LTR.test(c) ? "L" : "N"));
  const resolved = kind.map((k, i) => {
    if (k !== "N") return k;
    let before = "R";
    for (let j = i - 1; j >= 0; j--)
      if (kind[j] !== "N") {
        before = kind[j];
        break;
      }
    let after = "R";
    for (let j = i + 1; j < kind.length; j++)
      if (kind[j] !== "N") {
        after = kind[j];
        break;
      }
    return before === "L" && after === "L" ? "L" : "R";
  });
  const runs: { text: string; rtl: boolean }[] = [];
  chars.forEach((c, i) => {
    const rtl = resolved[i] === "R";
    const last = runs.at(-1);
    if (last && last.rtl === rtl) last.text += c;
    else runs.push({ text: c, rtl });
  });
  return runs.reverse().map((run) =>
    run.rtl
      ? {
          text: [...run.text]
            .reverse()
            .map((c) => MIRROR[c] ?? c)
            .join(""),
          rtl: true,
        }
      : run,
  );
}

interface Fonts {
  hebrew: PDFFont;
  hebrewBold: PDFFont;
  latin: PDFFont;
  latinBold: PDFFont;
  hebrewChars: Set<number>;
  latinChars: Set<number>;
}

/** Each piece of the text with the font that can draw it; a sign neither has becomes "?". */
function pieces(text: string, fonts: Fonts, bold: boolean): { text: string; font: PDFFont }[] {
  const hebrew = bold ? fonts.hebrewBold : fonts.hebrew;
  const latin = bold ? fonts.latinBold : fonts.latin;
  const out: { text: string; font: PDFFont }[] = [];
  for (const run of visualRuns(text)) {
    for (const raw of run.text) {
      const code = raw.codePointAt(0)!;
      const useHebrew = HEBREW.test(raw) ? fonts.hebrewChars.has(code) : false;
      const font = useHebrew ? hebrew : latin;
      const c = useHebrew || fonts.latinChars.has(code) ? raw : "?";
      const last = out.at(-1);
      if (last && last.font === font) last.text += c;
      else out.push({ text: c, font });
    }
  }
  // The Hebrew font turns Hebrew text around by itself when it draws it, so the Hebrew pieces,
  // already in drawing order, are handed to it the other way round.
  return out.map((part) =>
    part.font === hebrew ? { ...part, text: [...part.text].reverse().join("") } : part,
  );
}

const widthOf = (parts: { text: string; font: PDFFont }[], size: number) =>
  parts.reduce((sum, part) => sum + part.font.widthOfTextAtSize(part.text, size), 0);

/** Draws text with its right edge at `right` (or centred on it), cut with "…" to `max` points. */
function drawText(
  page: PDFPage,
  text: string,
  fonts: Fonts,
  options: {
    right: number;
    y: number;
    size?: number;
    bold?: boolean;
    max?: number;
    color?: ReturnType<typeof rgb>;
    center?: boolean;
  },
) {
  const size = options.size ?? SIZE;
  const bold = options.bold ?? false;
  let shown = text;
  let parts = pieces(shown, fonts, bold);
  if (options.max !== undefined) {
    while (shown.length > 1 && widthOf(parts, size) > options.max) {
      shown = shown.slice(0, -1);
      parts = pieces(`${shown.trimEnd()}…`, fonts, bold);
    }
  }
  const width = widthOf(parts, size);
  let x = options.center ? options.right - width / 2 : options.right - width;
  for (const part of parts) {
    page.drawText(part.text, {
      x,
      y: options.y,
      size,
      font: part.font,
      color: options.color ?? INK,
    });
    x += part.font.widthOfTextAtSize(part.text, size);
  }
}

export interface PdfColumn<Row> {
  title: string;
  /** In points; the columns of a table should add up to at most 786 (the page less its margins). */
  width: number;
  value: (row: Row) => string;
  color?: (row: Row) => ReturnType<typeof rgb> | undefined;
}

/** A table of the report: a heading over it, the rows, and a bold totals row under them. */
export interface PdfTable<Row> {
  heading: string;
  columns: PdfColumn<Row>[];
  rows: readonly Row[];
  totals?: string[];
}

export const kg = (value: number) => value.toFixed(2);
export const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");
export { RED, AMBER };

/**
 * A report as PDF bytes: the title and a few lines under it on the first page, then each table
 * in turn, its header row repeated on every new page, and "Page X of Y" at the foot of each.
 */
export async function tablePdf(report: {
  title: string;
  lines: string[];
  // Each table has its own kind of row.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  tables: PdfTable<any>[];
  /** "Page {page} of {pages}" with {page} and {pages} to fill in. */
  page: string;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(report.title);
  const [regular, boldFile] = await Promise.all([
    readFile(path.join(FONTS_DIR, "NotoSansHebrew-Regular.ttf")),
    readFile(path.join(FONTS_DIR, "NotoSansHebrew-Bold.ttf")),
  ]);
  const hebrew = await doc.embedFont(regular, { subset: true });
  const hebrewBold = await doc.embedFont(boldFile, { subset: true });
  const latin = await doc.embedFont(StandardFonts.Helvetica);
  const latinBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts: Fonts = {
    hebrew,
    hebrewBold,
    latin,
    latinBold,
    hebrewChars: new Set(hebrew.getCharacterSet()),
    latinChars: new Set(latin.getCharacterSet()),
  };

  const right = PAGE.width - MARGIN;
  let page = doc.addPage([PAGE.width, PAGE.height]);
  let y = PAGE.height - MARGIN;

  // The title block, on the first page only.
  drawText(page, report.title, fonts, { right, y: y - 14, size: 16, bold: true });
  y -= 30;
  for (const line of report.lines) {
    drawText(page, line, fonts, { right, y, size: 9, color: MUTED });
    y -= 13;
  }
  y -= 7;

  function newPage() {
    page = doc.addPage([PAGE.width, PAGE.height]);
    y = PAGE.height - MARGIN;
  }

  function heading(text: string) {
    if (y < MARGIN + ROW * 4) newPage();
    drawText(page, text, fonts, { right, y: y - 10, size: 11, bold: true });
    y -= 20;
  }

  function headerRow<Row>(columns: PdfColumn<Row>[]) {
    const width = columns.reduce((sum, c) => sum + c.width, 0);
    page.drawRectangle({
      x: right - width,
      y: y - ROW + 3,
      width,
      height: ROW,
      color: HEADER_FILL,
    });
    let edge = right;
    for (const column of columns) {
      drawText(page, column.title, fonts, {
        right: edge - 3,
        y: y - 7,
        bold: true,
        max: column.width - 6,
      });
      edge -= column.width;
    }
    y -= ROW;
  }

  function table<Row>(columns: PdfColumn<Row>[], list: readonly Row[], totalsRow?: string[]) {
    const width = columns.reduce((sum, c) => sum + c.width, 0);
    headerRow(columns);
    const draw = (
      values: string[],
      colors: (ReturnType<typeof rgb> | undefined)[],
      bold = false,
    ) => {
      if (y < MARGIN + ROW * 2) {
        newPage();
        headerRow(columns);
      }
      let edge = right;
      columns.forEach((column, index) => {
        drawText(page, values[index], fonts, {
          right: edge - 3,
          y: y - 7,
          bold,
          max: column.width - 6,
          color: colors[index],
        });
        edge -= column.width;
      });
      page.drawLine({
        start: { x: right - width, y: y - ROW + 3 },
        end: { x: right, y: y - ROW + 3 },
        thickness: 0.4,
        color: LINE,
      });
      y -= ROW;
    };
    for (const row of list)
      draw(
        columns.map((c) => c.value(row)),
        columns.map((c) => c.color?.(row)),
      );
    if (totalsRow) draw(totalsRow, [], true);
    y -= 14;
  }

  for (const each of report.tables) {
    heading(each.heading);
    table(each.columns, each.rows, each.totals);
  }

  // Page numbers at the foot of every page.
  const pages = doc.getPages();
  pages.forEach((each, index) => {
    drawText(
      each,
      report.page.replace("{page}", String(index + 1)).replace("{pages}", String(pages.length)),
      fonts,
      { right: PAGE.width / 2, y: MARGIN / 2, size: 8, color: MUTED, center: true },
    );
  });

  return doc.save();
}

/**
 * The inventory report as PDF bytes: the summary by item first, then every box. `note` is an
 * extra line under the count (that the list is filtered).
 */
export async function inventoryPdf(
  rows: readonly InventoryRow[],
  words: PdfWords,
  note?: string,
): Promise<Uint8Array> {
  const groups = groupByItem(rows);
  const all = totals(rows);
  const first = (group: (typeof groups)[number]) => group.rows[0];
  const sums = new Map(groups.map((group) => [first(group), group.sums]));
  const statusColor = (r: InventoryRow) =>
    r.status === "expired" ? RED : r.status === "soon" ? AMBER : undefined;

  const summary: PdfTable<InventoryRow> = {
    heading: words.summary.title,
    columns: [
      { title: words.columns.itemNumber, width: 90, value: (r) => r.itemNumber },
      { title: words.columns.item, width: 280, value: (r) => r.itemName },
      { title: words.columns.category, width: 160, value: (r) => r.category },
      { title: words.summary.boxes, width: 60, value: (r) => String(sums.get(r)?.boxes ?? 0) },
      { title: words.columns.weight, width: 70, value: (r) => kg(sums.get(r)?.kg ?? 0) },
    ],
    rows: groups.map(first),
    totals: [words.summary.total, "", "", String(all.boxes), kg(all.kg)],
  };

  const boxes: PdfTable<InventoryRow> = {
    heading: words.summary.boxesTitle,
    columns: [
      { title: words.columns.itemNumber, width: 64, value: (r) => r.itemNumber },
      { title: words.columns.item, width: 126, value: (r) => r.itemName },
      { title: words.columns.category, width: 72, value: (r) => r.category },
      { title: words.columns.warehouse, width: 64, value: (r) => r.warehouseName },
      { title: words.columns.barcode, width: 150, value: (r) => r.barcode },
      { title: words.columns.weight, width: 50, value: (r) => kg(r.weightKg) },
      { title: words.columns.slaughter, width: 54, value: (r) => dmy(r.slaughterDate) },
      { title: words.columns.expiry, width: 54, value: (r) => dmy(r.expiryDate) },
      {
        title: words.columns.daysLeft,
        width: 50,
        value: (r) => String(r.daysLeft),
        color: statusColor,
      },
      { title: words.columns.entered, width: 54, value: (r) => dmy(r.enteredDate) },
      {
        title: words.columns.status,
        width: 48,
        value: (r) => words.status[r.status],
        color: statusColor,
      },
    ],
    rows,
  };

  return tablePdf({
    title: words.title,
    lines: [words.date, words.count, ...(note ? [note] : [])],
    tables: [summary, boxes],
    page: words.page,
  });
}
