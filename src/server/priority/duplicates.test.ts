import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../db/connection";
import { boxes, prioritySends } from "../db/schema";
import { seed } from "../db/seed";
import {
  boxesToCheck,
  checkDuplicates,
  getDuplicateCheck,
  removeDuplicates,
  sendMissingBoxes,
} from "./duplicates";
import { setPriorityPaused } from "./pause";
import { savePriorityConnection } from "./settings";

const SECRET = "duplicates-test-secret-0123456789";
const actor = { id: null, display: "Pat Owner" };
let database: Database;
const DOC = "AS26000001";
const OTHER = "AS26000002";
// The last four digits are the weight: 12.50 kg each.
const TWICE = "000101234567890123456781250";
const ONCE = "000201234567890123456781250";
const MISSING = "000301234567890123456781250";

beforeAll(async () => {
  process.env.PRIORITY_MODE = "live";
  process.env.PRIORITY_WRITE = "on";
  database = createDatabase({ url: null, pgliteDataDir: null });
  await database.migrate();
  await seed(database.db, { email: "boss@example.com", password: "Temp-1234", name: "Boss" });
  await savePriorityConnection(
    database.db,
    { baseUrl: "https://erp.example.com/odata/democo", apiUser: "TEST-KEY-1234567890" },
    actor,
    SECRET,
  );
  const box = (barcode: string, receivedAt: Date) => ({
    barcode,
    source: "production" as const,
    itemNumber: "M1",
    running: barcode.slice(0, 4),
    slaughterDate: "2026-11-20",
    expiryDate: "2026-12-20",
    weightKg: 12.5,
    docno: DOC,
    warehouseCode: "Main",
    receivedByDisplay: "Pat",
    receivedAt,
  });
  const rows = await database.db
    .insert(boxes)
    .values([
      box(TWICE, new Date("2026-11-26T08:00:00Z")),
      box(ONCE, new Date("2026-11-26T09:00:00Z")),
      box(MISSING, new Date("2026-11-20T09:00:00Z")),
    ])
    .returning({ id: boxes.id });
  await database.db
    .insert(prioritySends)
    .values(rows.map((row) => ({ boxId: row.id, status: "sent" as const, sentAt: new Date() })));
}, 60_000);

afterAll(() => {
  delete process.env.PRIORITY_MODE;
  delete process.env.PRIORITY_WRITE;
});

/**
 * A Priority holding these receipt lines (document, line number, box) and this stock (lot,
 * quantity), and deleting a line on DELETE.
 */
function priority(lines: [string, number, string][], stock: [string, number][] = []) {
  const asked: { method: string; url: string }[] = [];
  const fetchImpl = (async (raw: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = decodeURIComponent(raw);
    asked.push({ method, url });
    const json = (value: unknown) => new Response(JSON.stringify({ value }), { status: 200 });
    const one = /DOCUMENTS_H\(DOCNO='([^']+)'/.exec(url)?.[1];
    if (method === "DELETE") {
      const kline = Number(/KLINE=(\d+)/.exec(url)?.[1]);
      lines = lines.filter(([docno, line]) => docno !== one || line !== kline);
      return new Response(null, { status: 204 });
    }
    if (one)
      return json(
        lines
          .filter(([docno]) => docno === one)
          .map(([, KLINE, TOPALLETNAME]) => ({ KLINE, TOPALLETNAME })),
      );
    if (url.includes("/DOCUMENTS_H")) {
      if (url.includes("$skip=0") === false) return json([]);
      const docs = [...new Set(lines.map(([docno]) => docno))];
      return json(
        docs.map((DOCNO) => ({
          DOCNO,
          TRANSORDER_H_SUBFORM: lines
            .filter(([docno]) => docno === DOCNO)
            .map(([, KLINE, TOPALLETNAME]) => ({ KLINE, TOPALLETNAME })),
        })),
      );
    }
    if (url.includes("/PARTBAL")) {
      if (url.includes("$skip=0") === false) return json([]);
      return json(stock.map(([ACTNAME, BALANCE]) => ({ ACTNAME, PARTNAME: "M1", BALANCE })));
    }
    return json([]);
  }) as unknown as typeof fetch;
  return { asked, fetchImpl, lines: () => lines };
}

describe("comparing Priority with this system", () => {
  it("lists every box received here and given to Priority", async () => {
    expect((await boxesToCheck(database.db)).map((box) => box.barcode).sort()).toEqual(
      [TWICE, ONCE, MISSING].sort(),
    );
  });

  it("finds the extra lines in any document, the boxes missing, and the weights several times over", async () => {
    const fake = priority(
      [
        [DOC, 1, TWICE],
        [DOC, 2, ONCE],
        [DOC, 3, TWICE],
        // The same box again, under another document.
        [OTHER, 7, TWICE],
      ],
      [
        [TWICE.slice(0, 16), 37.5],
        [ONCE.slice(0, 16), 12.5],
      ],
    );
    const check = await checkDuplicates(database.db, () => SECRET, actor, fake.fetchImpl);
    expect(check.found).toMatchObject([
      {
        barcode: TWICE,
        keep: { docno: DOC, kline: 1 },
        remove: [
          { docno: DOC, kline: 3 },
          { docno: OTHER, kline: 7 },
        ],
      },
    ]);
    expect(check.missing?.map((box) => box.barcode)).toEqual([MISSING]);
    expect(check.wrongWeight).toMatchObject([
      { barcode: TWICE, weightKg: 12.5, stockKg: 37.5, lines: 3 },
    ]);
    expect(check.perBox?.[ONCE]).toEqual({ lines: 1, inStock: true });
    // Nothing was deleted.
    expect(fake.asked.some((a) => a.method === "DELETE")).toBe(false);
    expect((await getDuplicateCheck(database.db))?.found).toHaveLength(1);
  });

  it("deletes only the extra lines still there, and keeps the line kept", async () => {
    // Since the check, line 3 was deleted by hand in Priority.
    const fake = priority([
      [DOC, 1, TWICE],
      [DOC, 2, ONCE],
      [OTHER, 7, TWICE],
    ]);
    const done = await removeDuplicates(database.db, () => SECRET, actor, fake.fetchImpl);
    expect(done).toEqual({ removed: 1, boxes: 1 });
    expect(fake.lines()).toEqual([
      [DOC, 1, TWICE],
      [DOC, 2, ONCE],
    ]);
    expect(fake.asked.filter((a) => a.method === "DELETE").map((a) => a.url)).toEqual([
      expect.stringContaining(`DOCNO='${OTHER}'`),
    ]);
    // Done: asked again, nothing more is deleted.
    const again = priority(fake.lines());
    expect(await removeDuplicates(database.db, () => SECRET, actor, again.fetchImpl)).toEqual({
      removed: 0,
      boxes: 0,
    });
    expect(again.asked).toEqual([]);
  });

  it("deletes nothing of a box whose kept line is gone", async () => {
    const fake = priority([
      [DOC, 3, TWICE],
      [OTHER, 7, TWICE],
    ]);
    await checkDuplicates(
      database.db,
      () => SECRET,
      actor,
      priority([
        [DOC, 1, TWICE],
        [DOC, 3, TWICE],
      ]).fetchImpl,
    );
    expect(await removeDuplicates(database.db, () => SECRET, actor, fake.fetchImpl)).toEqual({
      removed: 0,
      boxes: 0,
    });
    expect(fake.asked.some((a) => a.method === "DELETE")).toBe(false);
  });

  it("sends the missing boxes again, to be checked first like every send", async () => {
    await checkDuplicates(database.db, () => SECRET, actor, priority([[DOC, 1, TWICE]]).fetchImpl);
    expect(await sendMissingBoxes(database.db, actor)).toBe(2); // ONCE and MISSING
    const waiting = await database.db.select().from(prioritySends);
    expect(waiting.filter((row) => row.status === "pending")).toHaveLength(2);
  });

  it("asks Priority nothing while reading is paused", async () => {
    await setPriorityPaused(database.db, true, actor);
    const fake = priority([]);
    await expect(
      checkDuplicates(database.db, () => SECRET, actor, fake.fetchImpl),
    ).rejects.toMatchObject({ code: "UNAVAILABLE", reason: "PAUSED" });
    expect(fake.asked).toEqual([]);
    await setPriorityPaused(database.db, false, actor);
  });
});
