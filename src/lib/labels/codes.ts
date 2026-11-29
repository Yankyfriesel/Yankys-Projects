// The browser build is plain JavaScript (no canvas or DOM needed for SVG), so it also runs on the server.
import { toSVG } from "bwip-js/browser";
import { fromDDMMYY, toDDMMYY } from "../barcodes";

/**
 * Barcodes and QR codes as SVG, and the text an item label's QR code holds.
 * Everything here is pure: the same text always gives the same picture.
 */

const MAX_BARCODE_CHARS = 80;
const MAX_QR_CHARS = 500;
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/** Makes the picture fill its box: bars stretch, a QR code stays square. */
function fitted(svg: string, aspect: "none" | "xMidYMid meet"): string {
  return svg.replace("<svg ", `<svg width="100%" height="100%" preserveAspectRatio="${aspect}" `);
}

/** A Code 128 barcode, or null when the text cannot be one (empty, too long, not plain ASCII). */
export function barcodeSvg(text: string, showText: boolean): string | null {
  if (text.length === 0 || text.length > MAX_BARCODE_CHARS || !PRINTABLE_ASCII.test(text))
    return null;
  try {
    const svg = toSVG({
      bcid: "code128",
      text,
      includetext: showText,
      textxalign: "center",
      textsize: 9,
      textgaps: 1,
      height: 12,
      paddingwidth: 0,
      paddingheight: 0,
    });
    return fitted(svg, "none");
  } catch {
    return null;
  }
}

/** A QR code, or null for empty or very long text. */
export function qrSvg(text: string): string | null {
  if (text.length === 0 || text.length > MAX_QR_CHARS) return null;
  try {
    // `eclevel` (error correction: L, M, Q or H) is a valid option the library's types leave out.
    // H, the strongest: the code still reads with about 30% of it creased, curved or shiny.
    const options = Object.assign(
      { bcid: "qrcode", text, paddingwidth: 0, paddingheight: 0 },
      { eclevel: "H" },
    );
    return fitted(toSVG(options), "xMidYMid meet");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The QR code on an item label
// ---------------------------------------------------------------------------

/**
 * What the QR code on an item label holds, so that receiving can fill in the item,
 * the production certificate and the dates by one scan. A fresh format (nothing is
 * carried over from the old system), versioned so it can grow:
 *
 *   NF1|<item number>|<certificate number>|<slaughter DDMMYY>|<production DDMMYY>|<expiry DDMMYY>
 *
 * Example: NF1|N2015D-S|123456|231026|261026|041126
 */
export interface ItemLabelQr {
  itemNumber: string;
  certificateNo: string;
  slaughterDate: Date;
  productionDate: Date;
  expiryDate: Date;
}

const QR_PREFIX = "NF1";
const QR_FIELD = /^[^|\s]+$/;

export function buildItemLabelQr(f: ItemLabelQr): string {
  for (const [name, value] of [
    ["item number", f.itemNumber],
    ["certificate number", f.certificateNo],
  ] as const) {
    if (!QR_FIELD.test(value))
      throw new RangeError(`${name} must be one word without "|": "${value}"`);
  }
  return [
    QR_PREFIX,
    f.itemNumber,
    f.certificateNo,
    toDDMMYY(f.slaughterDate),
    toDDMMYY(f.productionDate),
    toDDMMYY(f.expiryDate),
  ].join("|");
}

/**
 * A scanner types the QR text as key presses. When the computer is set to Hebrew, the
 * letters without Shift come out as the Hebrew letters on the same keys (P → פ), so they
 * are turned back into the English letters of those keys.
 */
export const HEBREW_KEYS: Record<string, string> = {
  ק: "e", ר: "r", א: "t", ט: "y", ו: "u", ן: "i", ם: "o", פ: "p",
  ש: "a", ד: "s", ג: "d", כ: "f", ע: "g", י: "h", ח: "j", ל: "k", ך: "l", ף: ";",
  ז: "z", ס: "x", ב: "c", ה: "v", נ: "b", מ: "n", צ: "m", ת: ",", ץ: ".",
}; // prettier-ignore

/**
 * The same for a computer set to Arabic (the standard Arabic 101 keyboard). There, Shift does not
 * give the English capital either but other signs, so both are turned back: without Shift into the
 * small letter of the key, with Shift into the capital. Four keys type two letters (لا and the
 * like); they are undone first.
 */
export const ARABIC_PAIRS: [string, string][] = [
  ["لإ", "T"],
  ["لأ", "G"],
  ["لآ", "B"],
  ["لا", "b"],
];
export const ARABIC_KEYS: Record<string, string> = {
  ض: "q", ص: "w", ث: "e", ق: "r", ف: "t", غ: "y", ع: "u", ه: "i", خ: "o", ح: "p", ج: "[", د: "]",
  ش: "a", س: "s", ي: "d", ب: "f", ل: "g", ا: "h", ت: "j", ن: "k", م: "l", ك: ";", ط: "'",
  ئ: "z", ء: "x", ؤ: "c", ر: "v", ى: "n", ة: "m", و: ",", ز: ".", ظ: "/",
  "َ": "Q", "ً": "W", "ُ": "E", "ٌ": "R", إ: "Y", "‘": "U", "÷": "I", "×": "O",
  "؛": "P", "ِ": "A", "ٍ": "S", "]": "D", "[": "F", أ: "H", ـ: "J", "،": "K", "/": "L",
  "~": "Z", "ْ": "X", "}": "C", "{": "V", آ: "N", "’": "M",
}; // prettier-ignore
const ARABIC = /[؀-ۿ]/;

/** The scanned text as the label printed it: Hebrew- or Arabic-keyboard letters undone, stray spaces gone. */
export function normalizeScan(text: string): string {
  let scanned = text.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (ARABIC.test(scanned)) {
    for (const [pair, key] of ARABIC_PAIRS) scanned = scanned.split(pair).join(key);
    return Array.from(scanned)
      .map((char) => ARABIC_KEYS[char] ?? char)
      .join("");
  }
  return Array.from(scanned)
    .map((char) => HEBREW_KEYS[char] ?? char)
    .join("");
}

/**
 * The short form printed on item labels: "PL:" and the print's number. It has only capital
 * letters, digits and ":", which a QR code packs tightly, so the code is the smallest kind there
 * is (21 × 21 squares, up to ten million prints) with the strongest error correction: its squares
 * are large and it reads on a creased, curved vacuum pack. Receiving looks the number up.
 */
const SHORT_PREFIX = "PL:";
// A scanner with Caps Lock on may type ";" for ":" (the same key without Shift).
const SHORT_FORM = /^PL[:;](\d{1,9})$/;

export function shortItemLabelQr(number: number): string {
  return `${SHORT_PREFIX}${number}`;
}

/** The short form anywhere in a scan: some scanners add characters before or after the code. */
const SHORT_FORM_INSIDE = /PL[:;](\d{1,9})(?![0-9A-Z])/;

/** The print number of a short item label QR, or null when the text is not one. */
export function parseShortItemLabelQr(text: string): number | null {
  const scanned = normalizeScan(text).toUpperCase();
  const match = SHORT_FORM.exec(scanned) ?? SHORT_FORM_INSIDE.exec(scanned);
  return match ? Number(match[1]) : null;
}

/**
 * The fields of an item label's QR text, or null when the text is not one. The scan is
 * forgiving about how the scanner typed it (Hebrew keyboard, Caps Lock): the item number
 * is then matched to the catalog without regard to capital letters.
 */
export function parseItemLabelQr(text: string): ItemLabelQr | null {
  // Some scanners add characters before the code: it is read from "NF1|" on.
  let scanned = normalizeScan(text);
  const start = scanned.toUpperCase().indexOf(`${QR_PREFIX}|`);
  if (start > 0) scanned = scanned.slice(start);
  const parts = scanned.split("|");
  // ...or after it: the expiry date is its first six digits.
  if (parts.length === 6) parts[5] = parts[5].replace(/^(\d{6})\D.*$/, "$1");
  if (parts.length !== 6 || parts[0].toUpperCase() !== QR_PREFIX) return null;
  const [, itemNumber, certificateNo, slaughter, production, expiry] = parts;
  if (!QR_FIELD.test(itemNumber) || !QR_FIELD.test(certificateNo)) return null;
  const slaughterDate = fromDDMMYY(slaughter);
  const productionDate = fromDDMMYY(production);
  const expiryDate = fromDDMMYY(expiry);
  if (!slaughterDate || !productionDate || !expiryDate) return null;
  return { itemNumber, certificateNo, slaughterDate, productionDate, expiryDate };
}
