"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/server/db";
import { assertPermission, PermissionError } from "@/server/permissions";
import {
  deleteSchedule,
  MAX_DRIVER_NAME,
  MAX_SCHEDULE_NOTES,
  MAX_SCHEDULE_STOPS,
  MAX_STOP_NOTE,
  saveSchedule,
  ScheduleError,
  type ScheduleErrorCode,
} from "@/server/shipping-labels/schedules";

export type ScheduleActionError = ScheduleErrorCode | "NOT_ALLOWED" | "GENERIC";
type Failure = { ok: false; error: ScheduleActionError };

function failure(error: unknown, what: string): Failure {
  if (error instanceof PermissionError) return { ok: false, error: "NOT_ALLOWED" };
  if (error instanceof z.ZodError) return { ok: false, error: "INVALID_INPUT" };
  if (error instanceof ScheduleError) return { ok: false, error: error.code };
  console.error(`[schedule] ${what} failed`, error);
  return { ok: false, error: "GENERIC" };
}

const input = z.object({
  id: z.string().min(1).max(64).optional(),
  scheduleDate: z.string().max(10),
  driverName: z.string().max(MAX_DRIVER_NAME + 20),
  notes: z.string().max(MAX_SCHEDULE_NOTES + 20),
  stops: z
    .array(
      z.object({
        orderId: z.string().min(1).max(64),
        note: z.string().max(MAX_STOP_NOTE + 20),
      }),
    )
    .min(1)
    .max(MAX_SCHEDULE_STOPS),
});

export async function saveScheduleAction(
  data: z.infer<typeof input>,
): Promise<{ ok: true; id: string; moved: number } | Failure> {
  try {
    const access = await assertPermission("shipping.print");
    const saved = await saveSchedule(db, input.parse(data), access.actor);
    revalidatePath("/shipping-labels/schedule");
    return { ok: true, ...saved };
  } catch (error) {
    return failure(error, "saving a schedule");
  }
}

export async function deleteScheduleAction(id: string): Promise<{ ok: true } | Failure> {
  try {
    const access = await assertPermission("shipping.delete");
    await deleteSchedule(db, z.string().min(1).max(64).parse(id), access.actor);
    revalidatePath("/shipping-labels/schedule");
    return { ok: true };
  } catch (error) {
    return failure(error, "deleting a schedule");
  }
}
