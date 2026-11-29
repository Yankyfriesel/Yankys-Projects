import { beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../db/connection";
import { seed } from "../db/seed";
import {
  getCategoryLayouts,
  getLastOrigins,
  getPrintRules,
  PrintRulesError,
  rememberOrigins,
  setCategoryLayout,
  setPrintRules,
} from "./index";

const actor = { id: null, display: "Pia Print" };
let database: Database;

beforeAll(async () => {
  database = createDatabase({ url: null, pgliteDataDir: null });
  await database.migrate();
  await seed(database.db, { email: "boss@example.com", password: "Temp-1234", name: "Boss" });
}, 60_000);

describe("what the print window starts with", () => {
  it("remembers each item's last country, keeping the others", async () => {
    expect(await getLastOrigins(database.db)).toEqual({});
    await rememberOrigins(database.db, [{ itemNumber: "M1", origin: "פולין" }], actor);
    await rememberOrigins(
      database.db,
      [
        { itemNumber: "M2", origin: "ישראל" },
        { itemNumber: "M3", origin: "" },
      ],
      actor,
    );
    expect(await getLastOrigins(database.db)).toEqual({ M1: "פולין", M2: "ישראל" });
    await rememberOrigins(database.db, [{ itemNumber: "M1", origin: "ישראל" }], actor);
    expect((await getLastOrigins(database.db)).M1).toBe("ישראל");
  });

  it("keeps a label type per category, and clears it", async () => {
    await setCategoryLayout(database.db, "עגל", "layout-1", actor);
    await setCategoryLayout(database.db, "בקר", "layout-2", actor);
    expect(await getCategoryLayouts(database.db)).toEqual({ עגל: "layout-1", בקר: "layout-2" });
    await setCategoryLayout(database.db, "בקר", null, actor);
    expect(await getCategoryLayouts(database.db)).toEqual({ עגל: "layout-1" });
  });

  it("keep the order number rules and countries set in the settings, and refuse bad ones", async () => {
    expect(await getPrintRules(database.db)).toEqual({
      orderPrefix: "AS2600",
      orderDigits: 4,
      origins: ["ישראל", "פולין"],
    });
    const saved = await setPrintRules(
      database.db,
      { orderPrefix: " as2700 ", orderDigits: 3, origins: ["ישראל", " ספרד ", "ישראל", ""] },
      actor,
    );
    expect(saved).toEqual({ orderPrefix: "AS2700", orderDigits: 3, origins: ["ישראל", "ספרד"] });
    expect(await getPrintRules(database.db)).toEqual(saved);

    const refused = async (rules: Parameters<typeof setPrintRules>[1]) => {
      try {
        await setPrintRules(database.db, rules, actor);
      } catch (error) {
        return (error as PrintRulesError).code;
      }
      return null;
    };
    expect(await refused({ ...saved, orderPrefix: "AS-26" })).toBe("INVALID_PREFIX");
    expect(await refused({ ...saved, orderDigits: 0 })).toBe("INVALID_DIGITS");
    expect(await refused({ ...saved, orderDigits: 11 })).toBe("INVALID_DIGITS");
    expect(await refused({ ...saved, origins: [" "] })).toBe("INVALID_ORIGINS");
    expect(await getPrintRules(database.db)).toEqual(saved);
  });
});
