import { eq, gte, inArray } from "drizzle-orm";
import { todayIso } from "@/lib/i18n/format";
import { db } from "../db";
import { boxes, prioritySends } from "../db/schema";
import { appSecret } from "../settings/secret";
import { getShelfLives, withShelfLives } from "../shelf-lives";
import { getStorageTexts, withStorageTexts } from "../storage-texts";
import { withReceivedDates } from "./entered-dates";
import { FakePriorityClient } from "./fake";
import { LiveReadPriorityClient } from "./live";
import { readSetting } from "../settings";
import {
  PriorityError,
  type PriorityClient,
  type PriorityItem,
  type PriorityOrder,
  type PriorityStockBox,
  type PriorityWarehouse,
} from "./types";

export { PriorityError } from "./types";
export type {
  PriorityClient,
  PriorityErrorCode,
  PriorityItem,
  PriorityOrder,
  PriorityStockBox,
  PriorityWarehouse,
  ReceiveBoxInput,
} from "./types";

let live: LiveReadPriorityClient | null = null;

/**
 * The Priority connection for this process, chosen by PRIORITY_MODE:
 * "fake" (the default) is the stand-in; "live" reads items, warehouses and stock from the real
 * Priority, keeps orders on the stand-in, and refuses writes until Priority allows them.
 */
export function getPriorityClient(): PriorityClient {
  const mode = process.env.PRIORITY_MODE || "fake";
  if (mode === "live") {
    if (!live) {
      live = new LiveReadPriorityClient(db, appSecret);
      // Read once at start, so the first page opened does not wait for Priority.
      void Promise.allSettled([live.getItems(), live.getStockBoxes()]);
      // ...and refreshed in the background from then on, so nobody waits for Priority later either.
      live.keepWarm();
    }
    return withCategoryTexts(live, true);
  }
  return withCategoryTexts(new FakePriorityClient(db), false);
}

/** Makes the next page read Priority afresh instead of the answers kept for a few minutes. */
export function forgetPriorityAnswers(): void {
  live?.forget();
}

/**
 * What Priority answers, or, when it cannot be asked (paused, its allowance used up, not
 * answering) and has nothing kept, what this system has of its own. Other errors go through.
 */
async function orKept<T>(asked: Promise<T>, saved: () => Promise<T | undefined>): Promise<T> {
  try {
    return await asked;
  } catch (error) {
    if (!(error instanceof PriorityError) || error.code !== "UNAVAILABLE") throw error;
    const own = await saved().catch(() => undefined);
    if (own === undefined) throw error;
    console.warn("[priority] not answering: showing the data kept in this system");
    return own;
  }
}

/** The copy of the catalog and orders that receiving keeps (see receiving's readCatalog). */
async function savedCatalog(): Promise<
  { items: PriorityItem[]; orders: PriorityOrder[] } | undefined
> {
  return (
    await readSetting<{ items: PriorityItem[]; orders: PriorityOrder[] }>(
      db,
      "receiving.catalogSnapshot",
    )
  )?.value;
}

/**
 * The first factory day whose boxes are shown while Priority cannot be read: from when Priority
 * stopped answering (its allowance of reads was used up), as the owner chose.
 */
const SHOWN_FROM_DAY = "2026-11-25";

/**
 * The boxes received through this system since SHOWN_FROM_DAY, and not deleted. Older boxes may
 * long since have left the factory in Priority, so they are not shown as stock.
 */
async function boxesHere(): Promise<PriorityStockBox[]> {
  // A day earlier than that is asked of the database, and the factory day of each box decides.
  const from = new Date(Date.parse(`${SHOWN_FROM_DAY}T00:00:00Z`) - 24 * 60 * 60_000);
  const firstDay = SHOWN_FROM_DAY;
  const rows = (
    await db
      .select({
        barcode: boxes.barcode,
        itemNumber: boxes.itemNumber,
        weightKg: boxes.weightKg,
        expiryDate: boxes.expiryDate,
        warehouseCode: boxes.warehouseCode,
        receivedAt: boxes.receivedAt,
      })
      .from(boxes)
      .where(gte(boxes.receivedAt, from))
  ).filter((box) => todayIso(box.receivedAt) >= firstDay);
  return rows.map((box) => ({
    barcode: box.barcode,
    itemNumber: box.itemNumber,
    itemName: "",
    itemNameEn: "",
    warehouseCode: box.warehouseCode,
    weightKg: box.weightKg,
    expiryDate: box.expiryDate,
    enteredDate: box.receivedAt.toISOString().slice(0, 10),
  }));
}

/** The storage rooms the boxes and orders here name, by their codes. */
async function warehousesHere(): Promise<PriorityWarehouse[]> {
  const codes = new Set<string>();
  for (const box of await boxesHere()) if (box.warehouseCode) codes.add(box.warehouseCode);
  for (const order of (await savedCatalog())?.orders ?? [])
    if (order.warehouseCode) codes.add(order.warehouseCode);
  return [...codes].sort().map((code) => ({ code, name: code }));
}

/**
 * The stock with the boxes received here that Priority does not have yet (paused, or its
 * allowance used up): they are in the factory all the same.
 */
async function withWaitingBoxes(stock: PriorityStockBox[]): Promise<PriorityStockBox[]> {
  const waiting = await db
    .select({
      barcode: boxes.barcode,
      itemNumber: boxes.itemNumber,
      weightKg: boxes.weightKg,
      expiryDate: boxes.expiryDate,
      warehouseCode: boxes.warehouseCode,
      receivedAt: boxes.receivedAt,
    })
    .from(prioritySends)
    .innerJoin(boxes, eq(boxes.id, prioritySends.boxId))
    .where(inArray(prioritySends.status, ["pending", "failed"]));
  if (waiting.length === 0) return stock;
  const have = new Set(stock.map((box) => box.barcode));
  return [
    ...stock,
    ...waiting
      .filter((box) => !have.has(box.barcode))
      .map((box) => ({
        barcode: box.barcode,
        itemNumber: box.itemNumber,
        itemName: "",
        itemNameEn: "",
        warehouseCode: box.warehouseCode,
        weightKg: box.weightKg,
        expiryDate: box.expiryDate,
        enteredDate: box.receivedAt.toISOString().slice(0, 10),
      })),
  ];
}

/**
 * The same client, whose items take their category's storage text and shelf life (days from the
 * slaughter date to the expiry date) where Priority has none.
 */
function withCategoryTexts(client: PriorityClient, live: boolean): PriorityClient {
  // Only the real Priority falls back on what this system keeps; the stand-in's "not answering"
  // is there to try that, so it shows.
  const orSaved = live ? orKept : <T>(asked: Promise<T>) => asked;
  return {
    getItems: async () => {
      const [items, texts, days] = await Promise.all([
        orSaved(client.getItems(), async () => (await savedCatalog())?.items),
        getStorageTexts(db),
        getShelfLives(db),
      ]);
      return withShelfLives(withStorageTexts(items, texts), days);
    },
    getWarehouses: () => orSaved(client.getWarehouses(), warehousesHere),
    getStockBoxes: async () =>
      withReceivedDates(
        db,
        await orSaved(
          client.getStockBoxes().then(withWaitingBoxes),
          // Priority cannot be asked and nothing of its stock is kept: the boxes received here.
          () => boxesHere(),
        ),
      ),
    getOrders: () => orSaved(client.getOrders(), async () => (await savedCatalog())?.orders),
    receiveBox: (input) => client.receiveBox(input),
    removeBox: (input) => client.removeBox(input),
    getUsedLots: () => client.getUsedLots(),
    findBoxDocument: (barcode) => client.findBoxDocument(barcode),
  };
}
