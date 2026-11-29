import { beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../db/connection";
import { seed } from "../db/seed";
import { LiveReadPriorityClient } from "./live";
import { isPriorityPaused, setPriorityPaused, setSendingPaused } from "./pause";
import { savePriorityConnection } from "./settings";

const SECRET = "pause-test-secret-0123456789abcdef";
const actor = { id: null, display: "Pat Pause" };
let database: Database;

beforeAll(async () => {
  database = createDatabase({ url: null, pgliteDataDir: null });
  await database.migrate();
  await seed(database.db, { email: "boss@example.com", password: "Temp-1234", name: "Boss" });
  await savePriorityConnection(
    database.db,
    { baseUrl: "https://erp.example.com/odata/democo", apiUser: "TEST-KEY-1234567890" },
    actor,
    SECRET,
  );
}, 60_000);

describe("pausing Priority", () => {
  it("calls Priority for nothing while paused, and shows the catalog kept from before", async () => {
    const asked: string[] = [];
    const fetchImpl = (async (url: string) => {
      asked.push(url);
      return new Response(
        JSON.stringify({ value: [{ PARTNAME: "M1", PARTDES: "א", STATDES: "פעיל" }] }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const client = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    expect((await client.getItems()).map((i) => i.itemNumber)).toEqual(["M1"]);
    const before = asked.length;

    await setPriorityPaused(database.db, true, actor);
    expect(await isPriorityPaused(database.db)).toBe(true);
    // A new program (as after a restart): the catalog comes from the database, not Priority.
    const restarted = new LiveReadPriorityClient(database.db, () => SECRET, fetchImpl);
    expect((await restarted.getItems()).map((i) => i.itemNumber)).toEqual(["M1"]);
    expect(asked.length).toBe(before);

    // With reading paused, a box is not sent either: it is always checked in Priority first, so
    // it never goes in twice. It waits, without any call.
    const box = {
      source: "production" as const,
      docno: "AS26000001",
      barcode: "000101234567890123456789",
      itemNumber: "M1",
      weightKg: 1,
      expiryDate: "2026-12-01",
      warehouseCode: "Main",
    };
    process.env.PRIORITY_WRITE = "on";
    const methods: string[] = [];
    const writing = (async (url: string, init?: RequestInit) => {
      methods.push(init?.method ?? "GET");
      asked.push(url);
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch;
    const sender = new LiveReadPriorityClient(database.db, () => SECRET, writing);
    await expect(sender.receiveBox(box)).rejects.toMatchObject({
      code: "UNAVAILABLE",
      reason: "PAUSED",
    });
    expect(methods).toEqual([]);

    // With sending paused too, the box waits without any call.
    await setSendingPaused(database.db, true, actor);
    await expect(
      sender.receiveBox({ ...box, barcode: "000101234567890123456790" }),
    ).rejects.toMatchObject({
      code: "UNAVAILABLE",
      reason: "PAUSED",
    });
    expect(methods).toEqual([]);
    await setSendingPaused(database.db, false, actor);
    delete process.env.PRIORITY_WRITE;

    await setPriorityPaused(database.db, false, actor);
    expect(await isPriorityPaused(database.db)).toBe(false);
  });
});
