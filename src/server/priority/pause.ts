import { and, eq, inArray } from "drizzle-orm";
import { logFor, type Actor } from "../activity-log";
import type { Db } from "../db/connection";
import { prioritySends } from "../db/schema";
import { readSetting, writeSetting } from "../settings";

/**
 * Priority paused: nothing is asked of Priority and nothing is sent to it, while the work goes on.
 * The screens show the last data kept from Priority, and every box received waits here. Turned
 * off, the waiting boxes go to Priority together. For when Priority's allowance of API calls is
 * used up and is being raised.
 */

const KEY = "priority.paused";
/** Sending boxes is paused apart from reading: Priority's allowances for each are separate. */
const SEND_KEY = "priority.sendPaused";

let knownSend: { at: number; paused: boolean } | null = null;

/** Whether sending boxes to Priority is paused (reading has its own switch). */
export async function isSendingPaused(db: Db): Promise<boolean> {
  if (knownSend && Date.now() - knownSend.at < 5_000) return knownSend.paused;
  const paused = (await readSetting<boolean>(db, SEND_KEY))?.value === true;
  knownSend = { at: Date.now(), paused };
  return paused;
}

export async function setSendingPaused(db: Db, paused: boolean, actor: Actor): Promise<void> {
  await writeSetting(db, SEND_KEY, paused, actor.id);
  knownSend = { at: Date.now(), paused };
  if (!paused) {
    // The boxes waiting are due now.
    await db
      .update(prioritySends)
      .set({ nextAttemptAt: new Date() })
      .where(eq(prioritySends.status, "pending"));
  }
  await logFor(
    actor,
    "settings.prioritySendPaused",
    { entityType: "settings", entityId: SEND_KEY, details: { paused } },
    db,
  );
}

/** Why boxes were not sent that are worth sending again once Priority is back (not a bad box). */
const NOT_THE_BOX = ["PAUSED", "RATE_LIMITED", "AUTH_FAILED", "UNAVAILABLE", "BAD_REQUEST"];

// Read on every call to Priority, so it is kept here for a moment instead of asking the database
// each time.
let known: { at: number; paused: boolean } | null = null;

export async function isPriorityPaused(db: Db): Promise<boolean> {
  if (known && Date.now() - known.at < 5_000) return known.paused;
  const paused = (await readSetting<boolean>(db, KEY))?.value === true;
  known = { at: Date.now(), paused };
  return paused;
}

/**
 * Pauses or resumes. Resuming puts the boxes that failed because Priority would not take any call
 * (not because of the box) back in the queue, due now. Returns how many were put back.
 */
export async function setPriorityPaused(db: Db, paused: boolean, actor: Actor): Promise<number> {
  await writeSetting(db, KEY, paused, actor.id);
  known = { at: Date.now(), paused };
  let requeued = 0;
  if (!paused) {
    const rows = await db
      .update(prioritySends)
      .set({ status: "pending", attempts: 0, nextAttemptAt: new Date() })
      .where(and(eq(prioritySends.status, "failed"), inArray(prioritySends.lastError, NOT_THE_BOX)))
      .returning({ id: prioritySends.id });
    requeued = rows.length;
    // The ones waiting are due now as well, not at their next try.
    await db
      .update(prioritySends)
      .set({ nextAttemptAt: new Date() })
      .where(eq(prioritySends.status, "pending"));
  }
  await logFor(
    actor,
    "settings.priorityPaused",
    { entityType: "settings", entityId: KEY, details: { paused, requeued } },
    db,
  );
  return requeued;
}
