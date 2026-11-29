import { describe, expect, it } from "vitest";
import {
  addDays,
  barcodeWeightKg,
  stockWeightKg,
  buildBoxBarcode,
  fromDDMMYY,
  itemBarcodeTail,
  itemNumberDigits,
  localDate,
  parseBoxBarcode,
  parseVendorBarcode,
  slaughterDateOf,
  toDDMMYY,
  toISODate,
} from "./barcodes";

describe("slaughter date of a barcode", () => {
  it("is read from our own box barcode and from a vendor's, and nothing else", () => {
    expect(slaughterDateOf("000200020151810261511261402")).toBe("2026-10-18");
    // boxes received before the item part became 7 digits still read
    expect(slaughterDateOf("000220151810261511261402")).toBe("2026-10-18");
    expect(slaughterDateOf("380009001100726090728634301998")).toBe("2026-07-10");
    expect(slaughterDateOf("TEST-BOX-0001")).toBeNull();
    expect(slaughterDateOf("")).toBeNull();
  });
});

describe("vendor barcode", () => {
  it("splits the example in PLAN.md", () => {
    const r = parseVendorBarcode("380009001100726090728634301998");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.itemBarcodeTail).toBe("0009001");
    expect(toDDMMYY(r.value.slaughterDate)).toBe("100726");
    expect(toDDMMYY(r.value.expiryDate)).toBe("090728");
    expect(r.value.vendorRunning).toBe("63430");
    expect(r.value.weightKg).toBe(19.98);
  });

  it("refuses anything that does not start with 38", () => {
    expect(parseVendorBarcode("000212345671234561234561402")).toEqual({
      ok: false,
      problem: "NOT_VENDOR",
    });
    expect(parseVendorBarcode("")).toEqual({ ok: false, problem: "NOT_VENDOR" });
  });

  it("refuses wrong lengths, letters and impossible dates", () => {
    expect(parseVendorBarcode("38000900110072609072863430199")).toEqual({
      ok: false,
      problem: "BAD_SHAPE",
    });
    expect(parseVendorBarcode("38000900110072609072863430199x")).toEqual({
      ok: false,
      problem: "BAD_SHAPE",
    });
    expect(parseVendorBarcode("380009001311326090728634301998")).toEqual({
      ok: false,
      problem: "BAD_DATE",
    });
  });
});

describe("item number digits", () => {
  it("keeps only the digits, never padded", () => {
    expect(itemNumberDigits("N2015D-S")).toBe("2015");
    expect(itemNumberDigits("N15234F-C")).toBe("15234");
  });
});

describe("item barcode tail", () => {
  it("is the last 7 digits of the item barcode, and nothing when there are fewer", () => {
    expect(itemBarcodeTail("2000000002015")).toBe("0002015");
    expect(itemBarcodeTail(" 2000000002015 ")).toBe("0002015");
    expect(itemBarcodeTail("1234567")).toBe("1234567");
    expect(itemBarcodeTail("123456")).toBeNull();
    expect(itemBarcodeTail("")).toBeNull();
  });
});

describe("box barcode", () => {
  const slaughter = localDate(2026, 10, 18);
  const expiry = localDate(2026, 11, 15);

  it("is 27 digits: running, the item barcode's last 7 digits, dates and weight", () => {
    expect(
      buildBoxBarcode({
        running: 2,
        itemDigits: "0002015",
        slaughterDate: slaughter,
        expiryDate: expiry,
        weightKg: 14.02,
      }),
    ).toBe("000200020151810261511261402");
  });

  it("parses back", () => {
    const code = buildBoxBarcode({
      running: 17,
      itemDigits: "0015234",
      slaughterDate: slaughter,
      expiryDate: expiry,
      weightKg: 9.5,
    });
    expect(code).toHaveLength(27);
    expect(parseBoxBarcode(code)).toEqual({
      running: 17,
      itemDigits: "0015234",
      slaughterDate: slaughter,
      expiryDate: expiry,
      weightKg: 9.5,
    });
  });

  it("still reads the older 24 and 25 digit barcodes, which carry the item number's digits", () => {
    expect(parseBoxBarcode("000220151810261511261402")).toEqual({
      running: 2,
      itemDigits: "2015",
      slaughterDate: slaughter,
      expiryDate: expiry,
      weightKg: 14.02,
    });
    expect(parseBoxBarcode("0017152341810261511260950")?.itemDigits).toBe("15234");
  });

  it("will not build a barcode from anything but 7 digits", () => {
    const base = { running: 1, slaughterDate: slaughter, expiryDate: expiry, weightKg: 1 };
    expect(() => buildBoxBarcode({ ...base, itemDigits: "2015" })).toThrow(RangeError);
    expect(() => buildBoxBarcode({ ...base, itemDigits: "15234" })).toThrow(RangeError);
    expect(() => buildBoxBarcode({ ...base, itemDigits: "12345678" })).toThrow(RangeError);
  });

  it("rejects weights of 100 kg and more, and bad running numbers", () => {
    const base = { itemDigits: "0002015", slaughterDate: slaughter, expiryDate: expiry };
    expect(() => buildBoxBarcode({ ...base, running: 1, weightKg: 100 })).toThrow(RangeError);
    expect(() => buildBoxBarcode({ ...base, running: 0, weightKg: 1 })).toThrow(RangeError);
    expect(() => buildBoxBarcode({ ...base, running: 10000, weightKg: 1 })).toThrow(RangeError);
  });

  it("returns null for codes of the wrong shape or impossible dates", () => {
    expect(parseBoxBarcode("12345")).toBe(null);
    expect(parseBoxBarcode("0002301532102615112614020")).toBe(null);
    // 26 and 28 digits are not a box barcode
    expect(parseBoxBarcode("00020002015181026151126140")).toBe(null);
    expect(parseBoxBarcode("0002000201518102615112614020")).toBe(null);
  });
});

describe("date helpers", () => {
  it("formats and parses DDMMYY", () => {
    expect(toDDMMYY(localDate(2026, 1, 5))).toBe("050126");
    expect(fromDDMMYY("050126")).toEqual(localDate(2026, 1, 5));
    expect(fromDDMMYY("310226")).toBe(null);
  });

  it("adds days and formats ISO dates", () => {
    expect(toISODate(addDays(localDate(2026, 12, 30), 3))).toBe("2027-01-02");
  });
});

describe("the weight shown for a box in stock", () => {
  // Running 0001, item digits 9906575, slaughter 23/11/26, expiry 24/05/28, 11.15 kg.
  const box = "000199065752311262405281115";

  it("is the barcode's weight when Priority rounded it to a whole number", () => {
    expect(barcodeWeightKg(box)).toBe(11.15);
    expect(stockWeightKg(box, 11)).toBe(11.15);
    expect(stockWeightKg("000299065752311262405281320", 13)).toBe(13.2);
  });

  it("is the barcode's when Priority has the box several times over (it went in more than once)", () => {
    expect(stockWeightKg("000199012340311262405280590", 29.5)).toBe(5.9); // five times
    expect(stockWeightKg("000499012340311262405281155", 46.2)).toBe(11.55); // four times
    expect(stockWeightKg("000499012340311262405281155", 30)).toBe(30); // no multiple: Priority's
  });

  it("is Priority's when the difference is real, or the barcode has no weight", () => {
    expect(stockWeightKg(box, 6)).toBe(6); // part of the box was taken
    expect(stockWeightKg("0001990657523112", 11)).toBe(11); // the short lot number
    expect(barcodeWeightKg("0001990657523112")).toBeNull();
  });
});
