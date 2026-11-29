import { describe, expect, it } from "vitest";
import { localDate } from "../barcodes";
import {
  ARABIC_KEYS,
  ARABIC_PAIRS,
  barcodeSvg,
  buildItemLabelQr,
  HEBREW_KEYS,
  normalizeScan,
  parseItemLabelQr,
  parseShortItemLabelQr,
  qrSvg,
  shortItemLabelQr,
} from "./codes";
import { layoutSchema } from "./model";
import { STARTER_LAYOUTS } from "./starters";

/** What a scanner types for `text` with the computer set to Hebrew: letters without Shift turn Hebrew. */
function typedInHebrew(text: string): string {
  const onKey = Object.fromEntries(Object.entries(HEBREW_KEYS).map(([typed, key]) => [key, typed]));
  return Array.from(text.toLowerCase(), (char) => onKey[char] ?? char).join("");
}

/** What a scanner types for `text` with the computer set to Arabic, Shift held for the capitals. */
function typedInArabic(text: string): string {
  const onKey: Record<string, string> = Object.fromEntries(
    Object.entries(ARABIC_KEYS).map(([typed, key]) => [key, typed]),
  );
  for (const [typed, key] of ARABIC_PAIRS) onKey[key] = typed;
  return Array.from(text, (char) => onKey[char] ?? char).join("");
}

describe("barcodeSvg", () => {
  it("draws the same text the same way and different text differently", () => {
    const a = barcodeSvg("000220151810261511261402", true);
    expect(a).toMatch(/^<svg /);
    expect(a).toBe(barcodeSvg("000220151810261511261402", true));
    expect(a).not.toBe(barcodeSvg("000230151810261511261403", true));
  });

  it("fills its box and leaves the digits out when asked to", () => {
    const withText = barcodeSvg("2000000002015", true)!;
    const bare = barcodeSvg("2000000002015", false)!;
    expect(withText).toContain('width="100%" height="100%"');
    expect(withText).toContain('preserveAspectRatio="none"');
    expect(bare.length).toBeLessThan(withText.length);
  });

  it("refuses what cannot be a barcode: empty, too long, or not plain ASCII", () => {
    expect(barcodeSvg("", true)).toBeNull();
    expect(barcodeSvg("1".repeat(81), true)).toBeNull();
    expect(barcodeSvg("המבורגר", true)).toBeNull();
  });
});

describe("qrSvg", () => {
  it("draws a square code that keeps its proportions", () => {
    const svg = qrSvg("NF1|N2015D-S|123456|231026|261026|041126");
    expect(svg).toMatch(/^<svg /);
    expect(svg).toContain('preserveAspectRatio="xMidYMid meet"');
  });

  it("accepts Hebrew text and refuses empty or very long text", () => {
    expect(qrSvg("המבורגר בקר")).toMatch(/^<svg /);
    expect(qrSvg("")).toBeNull();
    expect(qrSvg("x".repeat(501))).toBeNull();
  });
});

describe("the item label QR text", () => {
  const label = {
    itemNumber: "N2015D-S",
    certificateNo: "123456",
    slaughterDate: localDate(2026, 10, 23),
    productionDate: localDate(2026, 10, 26),
    expiryDate: localDate(2026, 11, 4),
  };

  it("is one line with a version, the item, the certificate and three dates as DDMMYY", () => {
    expect(buildItemLabelQr(label)).toBe("NF1|N2015D-S|123456|231026|261026|041126");
  });

  it("reads back to the same fields", () => {
    expect(parseItemLabelQr(buildItemLabelQr(label))).toEqual(label);
    expect(parseItemLabelQr(`  ${buildItemLabelQr(label)}\n`)).toEqual(label);
  });

  it("reads a scan typed with the computer set to Hebrew or with Caps Lock on", () => {
    // Capital letters come through as they are; letters typed without Shift turn Hebrew.
    expect(parseItemLabelQr("NF1|N2015D-S|123456|231026|261026|041126\r")).toEqual(label);
    const small = { ...label, itemNumber: label.itemNumber.toLowerCase() };
    expect(parseItemLabelQr(buildItemLabelQr(label).toLowerCase())).toEqual(small);
    expect(typedInHebrew("PD-S")).toBe("פג-ד");
    expect(parseItemLabelQr(typedInHebrew(buildItemLabelQr(label)))).toEqual(small);
  });

  it("will not build text it could not read back", () => {
    expect(() => buildItemLabelQr({ ...label, itemNumber: "M30 15" })).toThrow(RangeError);
    expect(() => buildItemLabelQr({ ...label, certificateNo: "12|34" })).toThrow(RangeError);
    expect(() => buildItemLabelQr({ ...label, certificateNo: "" })).toThrow(RangeError);
  });

  it("refuses text that is not an item label QR", () => {
    expect(parseItemLabelQr("2000000002015")).toBeNull();
    expect(parseItemLabelQr("NF2|N2015D-S|123456|231026|261026|041126")).toBeNull();
    expect(parseItemLabelQr("NF1|N2015D-S|123456|231026|261026")).toBeNull();
    expect(parseItemLabelQr("NF1|N2015D-S|123456|311326|261026|041126")).toBeNull();
    expect(parseItemLabelQr("NF1||123456|231026|261026|041126")).toBeNull();
  });
});

describe("the short item label QR code", () => {
  /** How many squares wide a QR code is, from its picture. */
  const squares = (svg: string) => Number(/viewBox="0 0 (\d+)/.exec(svg)![1]) / 4;

  it("is the smallest QR code there is, with the strongest error correction", () => {
    // 21 × 21 squares up to ten million prints; the full text needs 37 × 37 at that strength.
    expect(squares(qrSvg(shortItemLabelQr(1))!)).toBe(21);
    expect(squares(qrSvg(shortItemLabelQr(9_999_999))!)).toBe(21);
    expect(squares(qrSvg("NF1|N15234F-C|AS26000062|231026|261026|041126")!)).toBe(37);
  });

  it("is read back however the scanner typed it", () => {
    expect(parseShortItemLabelQr(shortItemLabelQr(1234))).toBe(1234);
    expect(parseShortItemLabelQr(" PL:1234\r\n")).toBe(1234);
    expect(parseShortItemLabelQr("PL:1234".toLowerCase())).toBe(1234); // Caps Lock
    expect(parseShortItemLabelQr("PL;1234")).toBe(1234); // Caps Lock, ":" without Shift
    expect(parseShortItemLabelQr("פך:1234")).toBe(1234); // Hebrew keyboard
    // Arabic keyboard: Shift+P is "؛", Shift+L is "/", and ":" stays.
    expect(parseShortItemLabelQr("؛/:1234")).toBe(1234);
    // Some scanners add characters before or after the code.
    expect(parseShortItemLabelQr("]Q1PL:1234")).toBe(1234);
    expect(parseShortItemLabelQr("PL:1234\t")).toBe(1234);
    expect(parseShortItemLabelQr("PL:1234 ")).toBe(1234);
    expect(parseShortItemLabelQr("x PL:1234 y")).toBe(1234);
  });

  it("is read back from an Arabic keyboard, capitals and small letters alike", () => {
    // The item label typed with the computer set to Arabic: Shift+P is "؛", Shift+M is "’".
    expect(typedInArabic("PAD-SM")).toBe("؛ِ]-ٍ’");
    const typed = typedInArabic("NF1|N2015D-S|123456|231026|261026|041126");
    expect(parseItemLabelQr(typed)).toMatchObject({
      itemNumber: "N2015D-S",
      certificateNo: "123456",
    });
    // Small letters of the same keys.
    expect(normalizeScan("حشي")).toBe("pad");
    expect(normalizeScan("لا")).toBe("b");
  });

  it("finds the long code with characters before or after it", () => {
    const label = parseItemLabelQr("NF1|N2015D-S|123456|231026|261026|041126");
    expect(parseItemLabelQr("]Q1NF1|N2015D-S|123456|231026|261026|041126")).toEqual(label);
    expect(parseItemLabelQr("NF1|N2015D-S|123456|231026|261026|041126 x")).toEqual(label);
  });

  it("is not mistaken for anything else", () => {
    expect(parseShortItemLabelQr("NF1|N2015D-S|123456|231026|261026|041126")).toBeNull();
    expect(parseShortItemLabelQr("PL:")).toBeNull();
    expect(parseShortItemLabelQr("PL:12a")).toBeNull();
    expect(parseShortItemLabelQr("2000000002015")).toBeNull();
  });
});

describe("the starter layouts", () => {
  it.each(STARTER_LAYOUTS)("$name is a valid layout that fits inside its label", (layout) => {
    expect(layoutSchema.parse(layout).elements.length).toBeGreaterThan(0);
    for (const element of layout.elements) {
      expect(element.x).toBeGreaterThanOrEqual(0);
      expect(element.y).toBeGreaterThanOrEqual(0);
      expect(element.x + element.w).toBeLessThanOrEqual(layout.widthMm);
      expect(element.y + element.h).toBeLessThanOrEqual(layout.heightMm);
    }
  });

  it("put a QR code on the item label and a barcode on the box label", () => {
    const [item, box] = STARTER_LAYOUTS;
    expect(item.elements.some((e) => e.type === "qr")).toBe(true);
    expect(box.elements.some((e) => e.type === "barcode")).toBe(true);
  });
});
