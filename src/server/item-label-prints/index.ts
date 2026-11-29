import { eq } from "drizzle-orm";
import type { Actor } from "../activity-log";
import type { Db } from "../db/connection";
import { itemLabelPrints } from "../db/schema";

/**
 * Item label prints, so a label's QR code can hold just a short number ("PL:1234") instead of
 * every detail: fewer, larger squares that still scan on a creased vacuum pack. The full text is
 * kept here and handed back when the code is scanned at receiving.
 */

/** Saves the full QR text of a print and gives back its number. */
export async function saveItemLabelPrint(db: Db, qr: string, actor: Actor): Promise<number> {
  const [row] = await db
    .insert(itemLabelPrints)
    .values({ qr, createdBy: actor.id })
    .returning({ number: itemLabelPrints.number });
  return row.number;
}

/** The full QR text a print's number stands for, or null when there is no such print. */
export async function findItemLabelPrint(db: Db, number: number): Promise<string | null> {
  if (!Number.isSafeInteger(number) || number < 1) return null;
  const [row] = await db
    .select({ qr: itemLabelPrints.qr })
    .from(itemLabelPrints)
    .where(eq(itemLabelPrints.number, number))
    .limit(1);
  return row?.qr ?? null;
}
