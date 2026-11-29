import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { like } from "drizzle-orm";
import { settings } from "../db/schema";
import { deleteSetting } from "../settings";
import { createDatabase, type Database } from "../db/connection";
import { seed } from "../db/seed";
import { clearCooldown, getCooldown } from "./cooldown";
import { LiveReadPriorityClient, matchFullBarcodes, withChanges } from "./live";
import { savePriorityConnection } from "./settings";

const SECRET = "test-secret-that-is-long-enough-1234567890";
let database: Database;

beforeAll(async () => {
  database = createDatabase({ url: null, pgliteDataDir: null });
  await database.migrate();
  await seed(database.db, { email: "boss@example.com", password: "Temp-1234", name: "Boss" });
  await savePriorityConnection(
    database.db,
    { baseUrl: "https://erp.example.com/odata/democo", apiUser: "TEST-KEY-1234567890" },
    { id: null, display: "test" },
    SECRET,
  );
}, 60_000);

// Each test starts without receipt documents kept from an earlier one.
beforeEach(async () => {
  await deleteSetting(database.db, "priority.documents");
  await deleteSetting(database.db, "priority.stock");
  // ...nor the catalog and stock kept in the database for when Priority cannot be asked.
  await database.db.delete(settings).where(like(settings.key, "priority.saved.%"));
});

function answering(forms: Record<string, unknown[] | number>) {
  const asked: string[] = [];
  const fetchImpl = (async (url: string) => {
    asked.push(url);
    const form = new URL(url).pathname.split("/").pop() ?? "";
    const answer = forms[form];
    if (typeof answer === "number") return new Response("{}", { status: answer });
    return new Response(JSON.stringify({ value: answer ?? [] }), { status: 200 });
  }) as unknown as typeof fetch;
  return { asked, fetchImpl };
}

describe("the live read client", () => {
  it("maps items, keeping only active ones, in item number order", async () => {
    const { fetchImpl } = answering({
      LOGPART: [
        {
          PARTNAME: "M2",
          PARTDES: "ב",
          EPARTDES: "B",
          BARCODE: "2",
          FAMILYDES: "בשר",
          PRIZ_WKARTON: 15,
          STATDES: "פעיל",
          INVFLAG: "Y",
          PRIZ_LABTEXT: "",
        },
        {
          PARTNAME: "M1",
          PARTDES: "א",
          EPARTDES: "A",
          BARCODE: "1",
          FAMILYDES: "עוף",
          PRIZ_WKARTON: 0,
          STATDES: "פעיל",
          INVFLAG: "",
          PRIZ_LABTEXT: "קפוא",
        },
        { PARTNAME: "M0", PARTDES: "ישן", STATDES: "לא פעיל" },
      ],
    });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    const items = await client.getItems();
    expect(items.map((item) => item.itemNumber)).toEqual(["M1", "M2"]);
    expect(items[0]).toMatchObject({
      category: "עוף",
      weightKg: null,
      inventoryManaged: false,
      storageText: "קפוא",
    });
    expect(items[1]).toMatchObject({
      name: "ב",
      nameEn: "B",
      barcode: "2",
      weightKg: 15,
      inventoryManaged: true,
    });
  });

  it("maps stock boxes and takes the warehouses from them, asking Priority once", async () => {
    const { asked, fetchImpl } = answering({
      PARTBAL: [
        {
          ACTNAME: "3872935250106263",
          PARTNAME: "I1",
          PARTDES: "שקדים",
          WARHSNAME: "Main",
          BALANCE: 6.82,
          TOPP_EXPIRYDATE: "2028-05-31T00:00:00Z",
          LASTDATE: "2026-08-19T00:00:00Z",
        },
        {
          ACTNAME: "x2",
          PARTNAME: "I2",
          PARTDES: "ב",
          WARHSNAME: "200",
          BALANCE: 3,
          TOPP_EXPIRYDATE: null,
          LASTDATE: null,
        },
        { ACTNAME: "", PARTNAME: "I3", WARHSNAME: "Main", BALANCE: 1 },
        // A box at 0 is gone, even when Priority sends its line anyway.
        { ACTNAME: "0001301515102619", PARTNAME: "I4", WARHSNAME: "Main", BALANCE: 0 },
      ],
    });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    const boxes = await client.getStockBoxes();
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatchObject({
      barcode: "3872935250106263",
      warehouseCode: "Main",
      weightKg: 6.82,
      expiryDate: "2028-05-31",
      enteredDate: "2026-08-19",
    });
    expect((await client.getWarehouses()).map((warehouse) => warehouse.code)).toEqual([
      "200",
      "Main",
    ]);
    // The stock lines were asked once for the boxes; the rooms add one question per screen.
    expect(asked.filter((url) => url.includes("BALANCE"))).toHaveLength(1);
  });

  it("gives each box its full barcode from the receipt lines, not the lot prefix the stock list keeps", async () => {
    const lot = "3872908760607260";
    const stock = (weight: number) => ({
      ACTNAME: lot,
      PARTNAME: "M2055F-C",
      WARHSNAME: "Main",
      BALANCE: weight,
    });
    const line = (weight: number, tail: string) => ({
      PARTNAME: "M2055F-C",
      TQUANT: weight,
      TOACTNAME: lot,
      TOPALLETNAME: lot + tail,
    });
    const { fetchImpl } = answering({
      PARTBAL: [stock(21.12), stock(15.81), stock(15.81)],
      DOCUMENTS_H: [
        { DOCNO: "A", TRANSORDER_H_SUBFORM: [line(21.12, "100001"), line(15.81, "100002")] },
        { DOCNO: "B", TRANSORDER_H_SUBFORM: [line(15.81, "100003")] },
        { DOCNO: "C" },
      ],
    });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    const barcodes = (await client.getStockBoxes()).map((box) => box.barcode);
    expect(barcodes).toEqual([lot + "100001", lot + "100002", lot + "100003"]);
  });

  it("never counts a box as deleted while Priority's stock still has it on no document", async () => {
    const before = process.env.PRIORITY_WRITE;
    process.env.PRIORITY_WRITE = "on";
    try {
      const barcode = "000310102400711250105271420";
      const inStock = answering({
        TRANSORDER_H_SUBFORM: [],
        DOCUMENTS_H: [{ DOCNO: "A", TRANSORDER_H_SUBFORM: [] }],
        PARTBAL: [{ ACTNAME: barcode.slice(0, 16), PARTNAME: "M1", WARHSNAME: "Main", BALANCE: 9 }],
      });
      const client = new LiveReadPriorityClient(database.db, () => SECRET, inStock.fetchImpl);
      await expect(client.removeBox({ docno: "A", barcode })).rejects.toMatchObject({
        code: "UNKNOWN_BOX",
      });
      expect(inStock.asked.some((url) => url.includes("DELETE"))).toBe(false);

      // Gone from the stock too: nothing is left to delete in Priority.
      const gone = answering({ TRANSORDER_H_SUBFORM: [], DOCUMENTS_H: [], PARTBAL: [] });
      const after = new LiveReadPriorityClient(database.db, () => SECRET, gone.fetchImpl);
      await expect(after.removeBox({ docno: "A", barcode })).resolves.toBeUndefined();
    } finally {
      process.env.PRIORITY_WRITE = before;
    }
  });

  it("falls back to the stock list's own number when the receipt lines are refused", async () => {
    const { fetchImpl } = answering({
      PARTBAL: [{ ACTNAME: "3872908760607260", PARTNAME: "I1", WARHSNAME: "Main", BALANCE: 2 }],
      DOCUMENTS_H: 400,
    });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    expect((await client.getStockBoxes()).map((box) => box.barcode)).toEqual(["3872908760607260"]);
  });

  it("names the rooms from the receipt documents, including rooms with no stock", async () => {
    const { fetchImpl } = answering({
      PARTBAL: [{ WARHSNAME: "Main" }],
      DOCUMENTS_H: [
        { DOCNO: "D1", WARHSNAME: "Main", WARHSDES: "מקרר בשר" },
        { DOCNO: "D2", WARHSNAME: "Main", WARHSDES: "" },
        { DOCNO: "D3", WARHSNAME: "FRZ", WARHSDES: "מקפיא" },
      ],
    });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    expect(await client.getWarehouses()).toEqual([
      { code: "FRZ", name: "מקפיא" },
      { code: "Main", name: "מקרר בשר" },
    ]);
  });

  it("reads the open receipt documents as orders, with their own storage room", async () => {
    const { fetchImpl } = answering({
      DOCUMENTS_H: [
        {
          DOCNO: "AS26000062",
          CURDATE: "2026-11-01T00:00:00Z",
          WARHSNAME: "200",
          ASSCODESTATUS: "טיוטא",
        },
        {
          DOCNO: "AS26000012",
          CURDATE: "2026-08-10T00:00:00Z",
          WARHSNAME: "Main",
          ASSCODESTATUS: "לביצוע",
        },
        {
          DOCNO: "AS26000020",
          CURDATE: "2026-08-11T00:00:00Z",
          WARHSNAME: "Main",
          ASSCODESTATUS: "סופית",
        },
      ],
    });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    const orders = await client.getOrders();
    expect(orders.map((o) => [o.docno, o.status, o.warehouseCode])).toEqual([
      ["AS26000062", "open", "200"],
      ["AS26000020", "סופית", "Main"],
      ["AS26000012", "open", "Main"],
    ]);
    expect(orders.every((o) => o.kind === "production" && o.itemNumber === null)).toBe(true);
  });

  it("keeps a box waiting, as not sent, until writing into Priority is switched on", async () => {
    const client = new LiveReadPriorityClient(database.db, () => SECRET, answering({}).fetchImpl);
    await expect(
      client.receiveBox({
        source: "production",
        docno: "AS26000001",
        barcode: "1",
        itemNumber: "M1",
        weightKg: 1,
        expiryDate: "2026-12-01",
        warehouseCode: "Main",
      }),
    ).rejects.toMatchObject({ code: "WRITE_NOT_OPEN" });
  });

  it("rests after a wrong key and does not ask again", async () => {
    const { asked, fetchImpl } = answering({ LOGPART: 401 });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    // To the screens it is "not answering right now"; the reason is kept for the connection test.
    await expect(client.getItems()).rejects.toMatchObject({
      code: "UNAVAILABLE",
      reason: "AUTH_FAILED",
    });
    expect(await getCooldown(database.db)).not.toBeNull();
    await expect(client.getItems()).rejects.toMatchObject({
      code: "UNAVAILABLE",
      reason: "AUTH_FAILED",
    });
    expect(asked).toHaveLength(1);
  });

  it("rests when Priority's allowance of reads is used up, and shows the last answer meanwhile", async () => {
    await clearCooldown(database.db);
    let limit = false;
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      if (limit)
        return new Response(
          JSON.stringify({ error: { message: "API read transactions limit exceeded" } }),
          { status: 400 },
        );
      return new Response(JSON.stringify({ value: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    await client.getItems();
    limit = true;
    client.forget(); // as the refresh button does: the next page asks Priority itself

    // Priority refuses: no crash, the last answer is shown, and Priority is left alone.
    await expect(client.getItems()).resolves.toEqual([]);
    expect((await getCooldown(database.db))?.code).toBe("RATE_LIMITED");
    const after = asked.length;
    await expect(client.getWarehouses()).rejects.toMatchObject({
      code: "UNAVAILABLE",
      reason: "RATE_LIMITED",
    });
    expect(asked.length).toBe(after);
    await clearCooldown(database.db);
  });
});

describe("keeping the answers fresh", () => {
  it("asks again by itself for what was asked lately, so a page never waits for Priority", async () => {
    await clearCooldown(database.db); // an earlier test left Priority resting after a wrong key
    const { asked, fetchImpl } = answering({ PARTBAL: [] });
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    await client.getStockBoxes();
    const first = asked.length;
    expect(first).toBeGreaterThan(0);
    const stop = client.keepWarm(20);
    await new Promise((resolve) => setTimeout(resolve, 120));
    stop();
    expect(asked.length).toBeGreaterThan(first);
    const settled = asked.length;
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(asked.length).toBe(settled);
  });
});

describe("asking Priority only for what is new", () => {
  it("reads every receipt document once, then only the ones that can have changed", async () => {
    await clearCooldown(database.db);
    const asked: string[] = [];
    let answer: unknown[] = [
      { DOCNO: "OLD", CURDATE: "2026-01-05T00:00:00Z", ASSCODESTATUS: "סופית", WARHSNAME: "A" },
      { DOCNO: "OPEN", CURDATE: "2026-11-20T00:00:00Z", ASSCODESTATUS: "טיוטא", WARHSNAME: "B" },
    ];
    const fetchImpl = (async (url: string) => {
      asked.push(decodeURIComponent(url));
      return new Response(JSON.stringify({ value: answer }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    expect((await client.getOrders()).map((o) => o.docno).sort()).toEqual(["OLD", "OPEN"]);
    expect(asked.filter((u) => u.includes("DOCUMENTS_H"))).toHaveLength(1);
    expect(asked[0]).not.toContain("$filter");

    // The next reading asks only for open, recent and lately-open documents, and keeps the rest.
    answer = [
      { DOCNO: "OPEN", CURDATE: "2026-11-20T00:00:00Z", ASSCODESTATUS: "סופית", WARHSNAME: "B" },
    ];
    client.forget();
    const orders = await client.getOrders();
    const second = asked.filter((u) => u.includes("DOCUMENTS_H"))[1];
    expect(second).toContain("$filter=");
    expect(second).toContain("ASSCODESTATUS eq 'טיוטא'");
    expect(second).toContain("DOCNO eq 'OPEN'");
    expect(second).toMatch(/CURDATE ge \d{4}-\d{2}-\d{2}T00:00:00Z/);
    expect(orders.map((o) => [o.docno, o.status]).sort()).toEqual([
      ["OLD", "סופית"],
      ["OPEN", "סופית"],
    ]);

    // A new program (a restart) takes up the kept documents instead of reading them all again.
    const again = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    await again.getOrders();
    expect(asked.filter((u) => u.includes("DOCUMENTS_H"))[2]).toContain("$filter=");
  });

  it("reads the whole stock once, then only the lines dated since, and all of it again daily", async () => {
    await clearCooldown(database.db);
    const asked: string[] = [];
    const line = (act: number, warehouse: string, balance: number) => ({
      ACT: act,
      ACTNAME: `000${act}99012350311`,
      PARTNAME: "N4059",
      WARHSNAME: warehouse,
      BALANCE: balance,
      LASTDATE: "2026-11-29T00:00:00Z",
    });
    let answer: unknown[] = [line(1, "Main", 10), line(2, "Main", 11), line(3, "Main", 12)];
    const fetchImpl = (async (url: string) => {
      asked.push(decodeURIComponent(url));
      return new Response(JSON.stringify({ value: answer }), { status: 200 });
    }) as unknown as typeof fetch;
    const stockAsks = () => asked.filter((u) => u.includes("/PARTBAL"));
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    const weights = async (c: LiveReadPriorityClient) =>
      (await c.getStockBoxes()).map((box) => [box.warehouseCode, box.weightKg]).sort();

    expect(await weights(client)).toEqual([
      ["Main", 10],
      ["Main", 11],
      ["Main", 12],
    ]);
    expect(stockAsks()[0]).toContain("$filter=BALANCE gt 0");

    // Since then: box 1 left (Priority dated its line), box 2 moved to the freezer, box 4 came.
    answer = [line(1, "Main", 0), line(2, "Main", 0), line(2, "FRZ", 11), line(4, "Main", 13)];
    client.forget();
    expect(await weights(client)).toEqual([
      ["FRZ", 11],
      ["Main", 12],
      ["Main", 13],
    ]);
    expect(stockAsks()[1]).toMatch(/\$filter=LASTDATE ge \d{4}-\d{2}-\d{2}T00:00:00Z/);

    // A restart takes up the kept stock and still asks only for what changed.
    const again = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    answer = [];
    expect(await weights(again)).toHaveLength(3);
    expect(stockAsks()[2]).toContain("LASTDATE ge");

    // A day after the last full reading, everything is read again: box 3 had gone unnoticed.
    const kept = await database.db
      .select()
      .from(settings)
      .where(like(settings.key, "priority.stock"));
    const value = kept[0].value as { fullAt: string };
    await database.db
      .update(settings)
      .set({ value: { ...value, fullAt: "2026-01-01T00:00:00Z" } })
      .where(like(settings.key, "priority.stock"));
    answer = [line(2, "FRZ", 11), line(4, "Main", 13)];
    const nextDay = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    expect(await weights(nextDay)).toEqual([
      ["FRZ", 11],
      ["Main", 13],
    ]);
    expect(stockAsks()[3]).toContain("$filter=BALANCE gt 0");
  });

  it("shows a box sent from here in the stock without reading the stock again", () => {
    const box = {
      barcode: "B1",
      itemNumber: "M1",
      itemName: "",
      itemNameEn: "",
      warehouseCode: "Main",
      weightKg: 10,
      expiryDate: "2026-12-01",
      enteredDate: "2026-11-26",
    };
    const readAt = 1_000;
    // Sent after the stock was read: added.
    expect(
      withChanges([], readAt, new Map([["B1", { box, at: 2_000 }]]), new Map(), 3_000),
    ).toEqual([box]);
    // Sent before the reading: Priority's own answer counts (it may be gone since).
    expect(withChanges([], readAt, new Map([["B1", { box, at: 500 }]]), new Map(), 3_000)).toEqual(
      [],
    );
    // Taken out after the reading: hidden; Priority's stock already had it.
    expect(withChanges([box], readAt, new Map(), new Map([["B1", 2_000]]), 3_000)).toEqual([]);
  });
});

describe("matching stock lines to their full barcodes", () => {
  const key = "N4041|0003990123419112";
  const full = "000399012341911262005280780";

  it("finds a box whose stock Priority rounded to whole units (7.8 kg shown as 8)", () => {
    const receipts = new Map([[key, [{ full, weight: "7.80" }]]]);
    expect(
      matchFullBarcodes([{ key, weight: "8.00", short: "0003990123419112" }], receipts),
    ).toEqual([full]);
  });

  it("matches by weight first, and keeps the short number when the box cannot be told apart", () => {
    const k = "M2055F-C|3872908760607260";
    const receipts = new Map([
      [
        k,
        [
          { full: "A-15.81", weight: "15.81" },
          { full: "B-20.00", weight: "20.00" },
          { full: "C-21.00", weight: "21.00" },
        ],
      ],
    ]);
    const stock = [
      { key: k, weight: "22.00", short: "S1" },
      { key: k, weight: "15.81", short: "S2" },
      { key: k, weight: "23.00", short: "S3" },
    ];
    // 15.81 is matched by its weight; two lines and two receipts are left, so nobody can say which is which.
    expect(matchFullBarcodes(stock, receipts)).toEqual(["S1", "A-15.81", "S3"]);
  });
});
