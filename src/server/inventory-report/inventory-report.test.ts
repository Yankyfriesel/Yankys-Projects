import { beforeAll, describe, expect, it } from "vitest";
import { listActivity } from "../auth/admin-queries";
import { createDatabase, type Database } from "../db/connection";
import { seed } from "../db/seed";
import type { MailMessage } from "../mail";
import { FakePriorityClient } from "../priority/fake";
import {
  InventoryReportError,
  factoryHour,
  getReportRecipients,
  parseRecipients,
  runDailyReport,
  sendInventoryReport,
  setReportRecipients,
  stockRows,
} from "./index";
import { visualRuns } from "./pdf";

const actor = { id: null, display: "Rina Report" };
let database: Database;
let priority: FakePriorityClient;

beforeAll(async () => {
  database = createDatabase({ url: null, pgliteDataDir: null });
  await database.migrate();
  await seed(database.db, { email: "boss@example.com", password: "Temp-1234", name: "Boss" });
  priority = new FakePriorityClient(database.db);
}, 60_000);

/** 00:30 on 26/11/2026 in the factory (Israel, UTC+2 in winter). */
const MIDNIGHT = new Date("2026-11-25T22:30:00Z");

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

describe("the Hebrew text in the PDF", () => {
  it("is drawn in Hebrew order, with numbers and Latin kept as they are", () => {
    expect(visualRuns("שלום")).toEqual([{ text: "םולש", rtl: true }]);
    expect(visualRuns("N2015D-S")).toEqual([{ text: "N2015D-S", rtl: false }]);
    expect(visualRuns("המבורגר 150 גר׳").map((r) => r.text)).toEqual(["׳רג ", "150", " רגרובמה"]);
    expect(visualRuns("בריסקט (3)").map((r) => r.text)).toEqual(["(", "3", ") טקסירב"]);
  });
});

describe("the daily inventory email", () => {
  it("keeps the addresses, refusing ones that are not addresses", async () => {
    expect(parseRecipients(" A@Example.com,\nb@example.com  a@example.com ")).toEqual([
      "a@example.com",
      "b@example.com",
    ]);
    expect(() => parseRecipients("not an address")).toThrow(InventoryReportError);
    expect(parseRecipients("")).toEqual([]);
    await setReportRecipients(database.db, "owner@example.com", actor);
    expect(await getReportRecipients(database.db)).toEqual(["owner@example.com"]);
  });

  it("sends every box in stock as an Excel file and a PDF", async () => {
    const mail = catcher();
    const result = await sendInventoryReport(database.db, priority, MIDNIGHT, actor, mail.send);
    const rows = await stockRows(database.db, priority, MIDNIGHT);
    expect(result).toEqual({ to: ["owner@example.com"], boxes: rows.length });
    expect(rows.length).toBeGreaterThan(10);

    const [message] = mail.sent;
    expect(message.to).toBe("owner@example.com");
    expect(message.subject).toBe("דוח מלאי יומי 26/11/2026");
    expect(message.text).toContain(`${rows.length} ארגזים`);
    const [excel, pdf] = message.attachments!;
    expect(excel.filename).toBe("inventory-2026-11-26.xlsx");
    expect(Buffer.from(excel.content).subarray(0, 2).toString("latin1")).toBe("PK");
    expect(pdf.filename).toBe("inventory-2026-11-26.pdf");
    const bytes = Buffer.from(pdf.content);
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(bytes.length).toBeGreaterThan(5000);
    // To look at the files: REPORT_OUT=<folder> pnpm exec vitest run src/server/inventory-report
    if (process.env.REPORT_OUT) {
      const { writeFile } = await import("node:fs/promises");
      await writeFile(`${process.env.REPORT_OUT}/${excel.filename}`, excel.content);
      await writeFile(`${process.env.REPORT_OUT}/${pdf.filename}`, pdf.content);
    }

    const log = await listActivity(database.db, { action: "inventory.reportEmailed", page: 1 });
    expect(log.rows[0].details).toMatchObject({ to: ["owner@example.com"], boxes: rows.length });
  });

  it("goes once a night, between midnight and six, and again after a failure", async () => {
    expect(factoryHour(MIDNIGHT)).toBe(0);
    const mail = catcher();
    // Noon: not the time.
    expect(
      await runDailyReport(database.db, priority, new Date("2026-11-26T10:00:00Z"), mail.send),
    ).toBe("not-time");
    // A failed send gives the night back, so the next check sends it.
    expect(await runDailyReport(database.db, priority, MIDNIGHT, async () => false)).toBe("failed");
    expect(await runDailyReport(database.db, priority, MIDNIGHT, mail.send)).toBe("sent");
    expect(await runDailyReport(database.db, priority, MIDNIGHT, mail.send)).toBe("already-sent");
    expect(mail.sent).toHaveLength(1);
    // The next night.
    const next = new Date(MIDNIGHT.getTime() + 24 * 3600_000);
    expect(await runDailyReport(database.db, priority, next, mail.send)).toBe("sent");
    expect(mail.sent).toHaveLength(2);

    // With no address nothing is sent.
    await setReportRecipients(database.db, "", actor);
    const later = new Date(next.getTime() + 24 * 3600_000);
    expect(await runDailyReport(database.db, priority, later, mail.send)).toBe("no-recipients");
  });
});
