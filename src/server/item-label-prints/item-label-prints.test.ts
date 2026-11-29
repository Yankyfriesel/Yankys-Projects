import { beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../db/connection";
import { seed } from "../db/seed";
import { findItemLabelPrint, saveItemLabelPrint } from "./index";

const actor = { id: null, display: "Pia Print" };
let database: Database;

beforeAll(async () => {
  database = createDatabase({ url: null, pgliteDataDir: null });
  await database.migrate();
  await seed(database.db, { email: "boss@example.com", password: "Temp-1234", name: "Boss" });
}, 60_000);

describe("item label prints", () => {
  it("are numbered one after another and give back the text they stand for", async () => {
    const first = await saveItemLabelPrint(
      database.db,
      "NF1|M1|AS26000001|011126|011126|151126",
      actor,
    );
    const second = await saveItemLabelPrint(
      database.db,
      "NF1|M2|AS26000002|011126|011126|151126",
      actor,
    );
    expect(second).toBe(first + 1);
    expect(await findItemLabelPrint(database.db, first)).toBe(
      "NF1|M1|AS26000001|011126|011126|151126",
    );
    expect(await findItemLabelPrint(database.db, second)).toContain("|M2|");
  });

  it("find nothing for a number never printed", async () => {
    expect(await findItemLabelPrint(database.db, 99_999)).toBeNull();
    expect(await findItemLabelPrint(database.db, 0)).toBeNull();
  });
});
