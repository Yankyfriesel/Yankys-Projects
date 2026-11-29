import { beforeAll, describe, expect, it } from "vitest";
import { excelDay, excelFactoryTime } from "@/lib/inventory-sheet";
import { whatsappNumber } from "@/lib/whatsapp";
import { listActivity } from "../auth/admin-queries";
import { createDatabase, type Database } from "../db/connection";
import { seed } from "../db/seed";
import { InventoryReportError, stockRows } from "../inventory-report";
import type { MailMessage } from "../mail";
import { FakePriorityClient } from "../priority/fake";
import { receiveVendorBox } from "../receiving";
import { emailReport, reportFiles, ShareReportError } from "./index";

const actor = { id: null, display: "Sara Sender" };
let database: Database;
let priority: FakePriorityClient;

beforeAll(async () => {
  database = createDatabase({ url: null, pgliteDataDir: null });
  await database.migrate();
  await seed(database.db, { email: "boss@example.com", password: "Temp-1234", name: "Boss" });
  priority = new FakePriorityClient(database.db);
}, 60_000);

function catcher() {
  const sent: MailMessage[] = [];
  return {
    sent,
    send: async (message: MailMessage) => {
      sent.push(message);
      return true;
    },
  };
}

describe("the dates in the Excel files", () => {
  it("are the day itself and the factory's clock, whatever the computer's time zone", () => {
    expect(excelDay("2026-11-26").toISOString()).toBe("2026-11-26T00:00:00.000Z");
    // 08:15 in Israel in winter is 06:15 in world time; Excel is to show 08:15.
    expect(excelFactoryTime("2026-11-26T06:15:00.000Z").toISOString()).toBe(
      "2026-11-26T08:15:00.000Z",
    );
  });
});

describe("a WhatsApp number", () => {
  it("is digits with the country code, an Israeli 0 becoming 972", () => {
    expect(whatsappNumber("050-123 4567")).toBe("972501234567");
    expect(whatsappNumber("+972 50 123 4567")).toBe("972501234567");
    expect(whatsappNumber("00972501234567")).toBe("972501234567");
    expect(whatsappNumber("")).toBe("");
    expect(whatsappNumber("abc")).toBeNull();
    expect(whatsappNumber("123")).toBeNull();
  });
});

describe("a report sent from a screen", () => {
  it("emails the inventory as filtered, with both files, and logs it", async () => {
    const now = new Date();
    const all = await stockRows(database.db, priority, now);
    const chosen = all.slice(0, 3).map((row) => row.barcode);
    const mail = catcher();
    const result = await emailReport(
      database.db,
      priority,
      { kind: "inventory", barcodes: chosen, to: "Office@Example.com, b@example.com" },
      actor,
      now,
      mail.send,
    );
    expect(result).toEqual({ to: ["office@example.com", "b@example.com"], boxes: 3 });
    const [message] = mail.sent;
    expect(message.to).toBe("office@example.com, b@example.com");
    expect(message.subject).toMatch(/^דוח מלאי \d{2}\/\d{2}\/\d{4}$/);
    expect(message.text).toContain("Sara Sender");
    const [excel, pdf] = message.attachments!;
    expect(excel.filename).toMatch(/^inventory-.*\.xlsx$/);
    expect(Buffer.from(pdf.content).subarray(0, 4).toString("latin1")).toBe("%PDF");

    const log = await listActivity(database.db, { action: "inventory.reportShared", page: 1 });
    expect(log.rows[0].details).toMatchObject({ kind: "inventory", boxes: 3, filtered: true });
  });

  it("refuses bad addresses, and a filter that leaves no box", async () => {
    const mail = catcher();
    const send = (to: string, barcodes: string[] | null = null) =>
      emailReport(
        database.db,
        priority,
        { kind: "inventory", barcodes, to },
        actor,
        undefined,
        mail.send,
      );
    await expect(send("not an address")).rejects.toThrow(InventoryReportError);
    await expect(send("  ")).rejects.toMatchObject({ code: "NO_RECIPIENTS" });
    await expect(send("a@example.com", ["NO-SUCH-BOX"])).rejects.toThrow(ShareReportError);
    expect(mail.sent).toHaveLength(0);
  });

  it("makes the vendor list's files, once a vendor box is received", async () => {
    await expect(
      reportFiles(database.db, priority, "vendor", null, new Date()),
    ).rejects.toMatchObject({ code: "EMPTY" });
    const item = (await priority.getItems()).find((i) => i.barcode.length >= 7)!;
    await receiveVendorBox(
      database.db,
      priority,
      `38${item.barcode.slice(-7)}100726090728634301998`,
      actor,
    );
    const files = await reportFiles(database.db, priority, "vendor", null, new Date());
    expect(files.boxes).toBe(1);
    expect(files.pdf.filename).toMatch(/^vendor-.*\.pdf$/);
    expect(Buffer.from(files.pdf.content).subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(Buffer.from(files.excel.content).subarray(0, 2).toString("latin1")).toBe("PK");
    if (process.env.REPORT_OUT) {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(`${process.env.REPORT_OUT}/${files.pdf.filename}`, files.pdf.content);
      await writeFile(`${process.env.REPORT_OUT}/${files.excel.filename}`, files.excel.content);
    }
  });
});
