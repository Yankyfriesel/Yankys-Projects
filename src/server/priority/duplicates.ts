import { asc, eq, inArray } from "drizzle-orm";
import { logFor, type Actor } from "../activity-log";
import type { Db } from "../db/connection";
import { boxes, prioritySends } from "../db/schema";
import { readSetting, writeSetting } from "../settings";
import { getCooldown, startCooldown, startsCooldown } from "./cooldown";
import { OdataError, OdataHttp } from "./odata";
import { isPriorityPaused } from "./pause";
import { getPriorityConnection, readPriorityCredentials } from "./settings";
import { PriorityError, type PriorityItem } from "./types";

/**
 * Compares Priority with this system, box by box: every receipt document's lines, Priority's
 * stock, and every box received here. Finds the boxes on more than one receipt line (anywhere:
 * in their own document or another), the boxes sent from here that no receipt line has, and the
 * boxes Priority's stock lists more than once. At the owner's word the extra lines are deleted,
 * always keeping one, and the missing boxes are sent again (checked first, as every send is).
 */

const KEY = "priority.duplicates";
const DOCNO = /^[A-Za-z0-9._-]{1,40}$/;
/** More lines than any receipt document holds, so one read brings all of them. */
const ALL_LINES = "20000";
const DOCS_PAGE = 100;
const STOCK_PAGE = 500;
const MAX_PAGES = 200;
/** The first characters of a box barcode, the lot name Priority's stock keeps. */
const LOT_LENGTH = 16;

export interface BoxToCheck {
  barcode: string;
  itemNumber: string;
  itemName: string;
  weightKg: number;
  docno: string;
  receivedAt: Date;
  status: "pending" | "sent" | "failed";
  sentAt: Date | null;
}

/** One receipt line in Priority: its document and its line number. */
export interface LineRef {
  docno: string;
  kline: number;
}

export interface DuplicateBox {
  /** The document of the line kept (shown). */
  docno: string;
  barcode: string;
  itemNumber: string;
  itemName: string;
  weightKg: number;
  /** The line kept: in the box's own document when it is there, the first one Priority made. */
  keep: LineRef;
  /** The extra lines, to delete, in any document. */
  remove: LineRef[];
  /** Set once its extra lines are deleted. */
  removed?: boolean;
}

export interface MissingBox {
  barcode: string;
  itemNumber: string;
  itemName: string;
  weightKg: number;
  docno: string;
  receivedAt: string;
  status: BoxToCheck["status"];
}

export interface TwiceInStock {
  lot: string;
  itemNumber: string;
  lines: number;
  balance: number;
}

/** A box whose weight in Priority's stock is several times its own weight (the barcode's). */
export interface WrongWeight {
  barcode: string;
  itemNumber: string;
  itemName: string;
  docno: string;
  /** The box's own weight, as received here and in its barcode. */
  weightKg: number;
  /** What Priority's stock holds for it. */
  stockKg: number;
  /** How many receipt lines Priority has for it. */
  lines: number;
}

export interface DuplicateCheck {
  checkedAt: string;
  /** Boxes received here whose stock weight in Priority is several times their own. */
  wrongWeight?: WrongWeight[];
  /** Receipt documents read. */
  documents: number;
  /** Boxes received here. */
  boxes: number;
  found: DuplicateBox[];
  removedAt?: string;
  /** Boxes received here and sent, that no receipt line in Priority has. */
  missing?: MissingBox[];
  /** Boxes (lots) Priority's stock lists on more than one line. */
  twiceInStock?: TwiceInStock[];
  /** Lines in Priority's stock with a quantity, and the boxes (lots) they are. */
  stockLines?: number;
  stockBoxes?: number;
  /** For each box received here: how many receipt lines Priority has, and whether it is in stock. */
  perBox?: Record<string, { lines: number; inStock: boolean }>;
}

/** Every box received here that was given to Priority to send, with its send state. */
export async function boxesToCheck(db: Db): Promise<BoxToCheck[]> {
  const rows = await db
    .select({
      barcode: boxes.barcode,
      itemNumber: boxes.itemNumber,
      weightKg: boxes.weightKg,
      docno: boxes.docno,
      receivedAt: boxes.receivedAt,
      status: prioritySends.status,
      sentAt: prioritySends.sentAt,
    })
    .from(prioritySends)
    .innerJoin(boxes, eq(boxes.id, prioritySends.boxId))
    .orderBy(asc(boxes.docno), asc(boxes.receivedAt));
  const names = new Map(
    (
      (await readSetting<{ items: PriorityItem[] }>(db, "receiving.catalogSnapshot"))?.value
        ?.items ?? []
    ).map((item) => [item.itemNumber, item.name]),
  );
  return rows.map((row) => ({ ...row, itemName: names.get(row.itemNumber) ?? "" }));
}

export async function getDuplicateCheck(db: Db): Promise<DuplicateCheck | null> {
  return (await readSetting<DuplicateCheck>(db, KEY))?.value ?? null;
}

const linesOf = (docno: string) => `DOCUMENTS_H(DOCNO='${docno}',TYPE='H')/TRANSORDER_H_SUBFORM`;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** All the lines of one document, as line number by box barcode: one read of Priority. */
async function linesByBox(http: OdataHttp, docno: string): Promise<Map<string, number[]>> {
  const found = await http.get<{ value?: { KLINE?: unknown; TOPALLETNAME?: unknown }[] }>(
    linesOf(docno),
    { $select: "KLINE,TOPALLETNAME", $top: ALL_LINES },
  );
  const byBox = new Map<string, number[]>();
  for (const row of found.value ?? []) {
    const kline = Number(row.KLINE);
    const barcode = text(row.TOPALLETNAME);
    if (!Number.isInteger(kline) || !barcode) continue;
    byBox.set(barcode, [...(byBox.get(barcode) ?? []), kline]);
  }
  for (const lines of byBox.values()) lines.sort((a, b) => a - b);
  return byBox;
}

/** Every receipt line in Priority, by box barcode, in document and line order. */
async function allReceiptLines(
  http: OdataHttp,
): Promise<{ documents: number; byBox: Map<string, LineRef[]> }> {
  const byBox = new Map<string, LineRef[]>();
  let documents = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await http.get<{ value?: Record<string, unknown>[] }>("DOCUMENTS_H", {
      $select: "DOCNO",
      $expand: "TRANSORDER_H_SUBFORM($select=KLINE,TOPALLETNAME)",
      $top: String(DOCS_PAGE),
      $skip: String(page * DOCS_PAGE),
    });
    const docs = Array.isArray(data.value) ? data.value : [];
    for (const doc of docs) {
      const docno = text(doc.DOCNO);
      if (!docno) continue;
      documents += 1;
      const lines = Array.isArray(doc.TRANSORDER_H_SUBFORM)
        ? (doc.TRANSORDER_H_SUBFORM as Record<string, unknown>[])
        : [];
      for (const line of lines) {
        const kline = Number(line.KLINE);
        const barcode = text(line.TOPALLETNAME);
        if (!Number.isInteger(kline) || !barcode) continue;
        byBox.set(barcode, [...(byBox.get(barcode) ?? []), { docno, kline }]);
      }
    }
    if (docs.length < DOCS_PAGE) break;
  }
  for (const lines of byBox.values())
    lines.sort((a, b) => a.docno.localeCompare(b.docno) || a.kline - b.kline);
  return { documents, byBox };
}

/** Priority's stock lines with a quantity: the lot, the item and the quantity of each. */
async function stockLines(
  http: OdataHttp,
): Promise<{ lot: string; itemNumber: string; balance: number }[]> {
  const all: { lot: string; itemNumber: string; balance: number }[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await http.get<{ value?: Record<string, unknown>[] }>("PARTBAL", {
      $select: "ACTNAME,PARTNAME,BALANCE",
      $filter: "BALANCE gt 0",
      $top: String(STOCK_PAGE),
      $skip: String(page * STOCK_PAGE),
    });
    const rows = Array.isArray(data.value) ? data.value : [];
    for (const row of rows) {
      const balance = typeof row.BALANCE === "number" ? row.BALANCE : 0;
      if (balance > 0 && text(row.ACTNAME))
        all.push({ lot: text(row.ACTNAME), itemNumber: text(row.PARTNAME), balance });
    }
    if (rows.length < STOCK_PAGE) break;
  }
  return all;
}

/** Priority, ready to be asked; refuses (UNAVAILABLE) while it cannot or must not be read. */
async function priorityHttp(db: Db, secret: () => string, fetchImpl?: typeof fetch) {
  if (process.env.PRIORITY_MODE !== "live") throw new PriorityError("UNAVAILABLE");
  if (await isPriorityPaused(db)) throw new PriorityError("UNAVAILABLE", "PAUSED");
  const cooldown = await getCooldown(db);
  if (cooldown) throw new PriorityError("UNAVAILABLE", cooldown.code);
  const credentials = readPriorityCredentials(await getPriorityConnection(db), secret());
  if (!credentials) throw new PriorityError("UNAVAILABLE");
  return new OdataHttp(credentials, fetchImpl);
}

/** Priority's refusal as a PriorityError; a refusal for its limits rests Priority a while. */
async function asPriorityError(db: Db, error: unknown): Promise<never> {
  if (!(error instanceof OdataError)) throw error;
  if (startsCooldown(error.code)) await startCooldown(db, error.code);
  if (error.status === 403) throw new PriorityError("WRITE_NOT_OPEN");
  if (["UNAVAILABLE", "AUTH_FAILED", "RATE_LIMITED"].includes(error.code))
    throw new PriorityError("UNAVAILABLE", error.code, `${error.status ?? ""}: ${error.detail}`);
  throw new PriorityError("BAD_REQUEST", null, `${error.status ?? ""}: ${error.detail}`);
}

/**
 * Reads every receipt document and Priority's stock, and compares them with the boxes received
 * here. Nothing is deleted or sent; the answer is kept to be shown and approved.
 */
export async function checkDuplicates(
  db: Db,
  secret: () => string,
  actor: Actor,
  fetchImpl?: typeof fetch,
): Promise<DuplicateCheck> {
  const http = await priorityHttp(db, secret, fetchImpl);
  const here = await boxesToCheck(db);
  let receipts: Awaited<ReturnType<typeof allReceiptLines>>;
  let stock: Awaited<ReturnType<typeof stockLines>>;
  try {
    receipts = await allReceiptLines(http);
    stock = await stockLines(http);
  } catch (error) {
    return asPriorityError(db, error);
  }

  const found: DuplicateBox[] = [];
  const missing: MissingBox[] = [];
  const perBox: Record<string, { lines: number; inStock: boolean }> = {};
  const lotsInStock = new Set(stock.map((line) => line.lot.slice(0, LOT_LENGTH)));
  for (const box of here) {
    const lines = receipts.byBox.get(box.barcode) ?? [];
    perBox[box.barcode] = {
      lines: lines.length,
      inStock: lotsInStock.has(box.barcode.slice(0, LOT_LENGTH)),
    };
    if (lines.length === 0) {
      if (box.status === "sent")
        missing.push({
          barcode: box.barcode,
          itemNumber: box.itemNumber,
          itemName: box.itemName,
          weightKg: box.weightKg,
          docno: box.docno,
          receivedAt: box.receivedAt.toISOString(),
          status: box.status,
        });
      continue;
    }
    if (lines.length < 2) continue;
    // The line kept is the first one in the box's own document, else the first one anywhere.
    const keep = lines.find((line) => line.docno === box.docno) ?? lines[0];
    found.push({
      docno: keep.docno,
      barcode: box.barcode,
      itemNumber: box.itemNumber,
      itemName: box.itemName,
      weightKg: box.weightKg,
      keep,
      remove: lines.filter((line) => line !== keep),
    });
  }

  const byLot = new Map<string, TwiceInStock>();
  for (const line of stock) {
    const seen = byLot.get(line.lot);
    if (seen) {
      seen.lines += 1;
      seen.balance += line.balance;
    } else
      byLot.set(line.lot, {
        lot: line.lot,
        itemNumber: line.itemNumber,
        lines: 1,
        balance: line.balance,
      });
  }
  const twiceInStock = [...byLot.values()].filter((lot) => lot.lines > 1);

  // Each box is its own lot in Priority's stock. A box that went in more than once has its weight
  // added each time, so its stock is a multiple of the weight it really has.
  const stockByLot = new Map<string, number>();
  for (const line of stock) {
    const lot = line.lot.slice(0, LOT_LENGTH);
    stockByLot.set(lot, (stockByLot.get(lot) ?? 0) + line.balance);
  }
  const wrongWeight: WrongWeight[] = [];
  for (const box of here) {
    const stockKg = stockByLot.get(box.barcode.slice(0, LOT_LENGTH));
    if (stockKg === undefined || box.weightKg <= 0) continue;
    if (stockKg < box.weightKg * 1.5) continue;
    wrongWeight.push({
      barcode: box.barcode,
      itemNumber: box.itemNumber,
      itemName: box.itemName,
      docno: box.docno,
      weightKg: box.weightKg,
      stockKg: Math.round(stockKg * 100) / 100,
      lines: receipts.byBox.get(box.barcode)?.length ?? 0,
    });
  }

  const check: DuplicateCheck = {
    checkedAt: new Date().toISOString(),
    wrongWeight,
    documents: receipts.documents,
    boxes: here.length,
    found,
    missing,
    twiceInStock,
    stockLines: stock.length,
    stockBoxes: byLot.size,
    perBox,
  };
  await writeSetting(db, KEY, check, actor.id);
  await logFor(
    actor,
    "receiving.duplicatesChecked",
    {
      details: {
        documents: check.documents,
        duplicated: found.length,
        missing: missing.length,
        twiceInStock: twiceInStock.length,
        wrongWeight: wrongWeight.length,
      },
    },
    db,
  );
  return check;
}

/**
 * Deletes the extra lines the last check found, and only those: each document is read again
 * first, and a line is deleted only when it is still there and the line kept for its box is
 * still there too, so a box always keeps one line. Returns how many lines were deleted.
 */
export async function removeDuplicates(
  db: Db,
  secret: () => string,
  actor: Actor,
  fetchImpl?: typeof fetch,
): Promise<{ removed: number; boxes: number }> {
  if (process.env.PRIORITY_WRITE !== "on") throw new PriorityError("WRITE_NOT_OPEN");
  const check = await getDuplicateCheck(db);
  // A check kept from before (one document per box, line numbers alone) is not used.
  const toDo = (check?.found ?? []).filter(
    (box) => !box.removed && typeof box.keep === "object" && box.remove.length > 0,
  );
  if (!check || toDo.length === 0) return { removed: 0, boxes: 0 };
  const http = await priorityHttp(db, secret, fetchImpl);
  let removed = 0;
  let boxesDone = 0;
  try {
    const docs = [
      ...new Set(toDo.flatMap((box) => [box.keep.docno, ...box.remove.map((l) => l.docno)])),
    ].filter((docno) => DOCNO.test(docno));
    // Every document involved is read before the deletions and again after them.
    const before = new Map<string, Map<string, number[]>>();
    for (const docno of docs) before.set(docno, await linesByBox(http, docno));
    const has = (lines: Map<string, Map<string, number[]>>, barcode: string, line: LineRef) =>
      (lines.get(line.docno)?.get(barcode) ?? []).includes(line.kline);
    const deleted = new Map<DuplicateBox, LineRef[]>();
    for (const box of toDo) {
      // The line kept must still be there, or nothing of this box is deleted.
      if (!has(before, box.barcode, box.keep)) continue;
      const extra = box.remove.filter(
        (line) => DOCNO.test(line.docno) && has(before, box.barcode, line),
      );
      deleted.set(box, extra);
      for (const line of extra) {
        try {
          await http.delete(`${linesOf(line.docno)}(KLINE=${line.kline})`);
        } catch (error) {
          // Priority may complain and still delete it: asked below.
          if (!(error instanceof OdataError) || error.status === null || error.status === 403)
            throw error;
        }
      }
    }
    const after = new Map<string, Map<string, number[]>>();
    for (const docno of docs) after.set(docno, await linesByBox(http, docno));
    for (const box of toDo) {
      const gone = (deleted.get(box) ?? []).filter((line) => !has(after, box.barcode, line));
      removed += gone.length;
      const left = box.remove.filter((line) => has(after, box.barcode, line));
      if (left.length === 0 && has(after, box.barcode, box.keep)) {
        box.removed = true;
        boxesDone += 1;
      }
    }
  } catch (error) {
    await saveProgress(db, check, actor);
    await asPriorityError(db, error);
  }
  await saveProgress(db, check, actor);
  await logFor(
    actor,
    "receiving.duplicatesRemoved",
    { details: { lines: removed, boxes: boxesDone } },
    db,
  );
  return { removed, boxes: boxesDone };
}

async function saveProgress(db: Db, check: DuplicateCheck, actor: Actor) {
  if (check.found.some((box) => box.removed)) check.removedAt = new Date().toISOString();
  await writeSetting(db, KEY, check, actor.id);
}

/**
 * Sends again the boxes the last check found missing in Priority: they wait to be sent like any
 * box, and every send asks Priority first whether the box is there already, so none goes in twice.
 */
export async function sendMissingBoxes(db: Db, actor: Actor): Promise<number> {
  const check = await getDuplicateCheck(db);
  const barcodes = (check?.missing ?? []).map((box) => box.barcode);
  if (barcodes.length === 0) return 0;
  const ids = (
    await db.select({ id: boxes.id }).from(boxes).where(inArray(boxes.barcode, barcodes))
  ).map((row) => row.id);
  if (ids.length === 0) return 0;
  const queued = await db
    .update(prioritySends)
    .set({ status: "pending", attempts: 0, lastError: null, nextAttemptAt: new Date() })
    .where(inArray(prioritySends.boxId, ids))
    .returning({ id: prioritySends.id });
  if (check) {
    check.missing = [];
    await writeSetting(db, KEY, check, actor.id);
  }
  await logFor(
    actor,
    "receiving.sendRetried",
    { details: { count: queued.length, missing: true } },
    db,
  );
  return queued.length;
}
