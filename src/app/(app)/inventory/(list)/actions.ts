"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/server/db";
import { assertPermission, PermissionError } from "@/server/permissions";
import { getPriorityClient } from "@/server/priority";
import { deleteBox, DeleteBoxError, type DeleteBoxErrorCode } from "@/server/receiving";
import type { DeleteResult } from "../../receiving/actions";

/**
 * Deletes a box from stock: out of Priority first (its line on the receipt document), then out of
 * this system when it was received here. Needs "inventory.delete". When Priority does not answer
 * or keeps the box, nothing is deleted.
 */
export async function deleteInventoryBoxAction(barcode: string): Promise<DeleteResult> {
  try {
    const access = await assertPermission("inventory.delete");
    z.string().min(1).max(60).parse(barcode);
    await deleteBox(db, getPriorityClient(), barcode, access.actor);
    revalidatePath("/inventory");
    revalidatePath("/receiving");
    return { ok: true };
  } catch (error) {
    if (error instanceof PermissionError) return { ok: false, error: "NOT_ALLOWED" };
    if (error instanceof z.ZodError) return { ok: false, error: "INVALID_INPUT" };
    if (error instanceof DeleteBoxError) return { ok: false, error: error.code };
    console.error("[inventory] a box could not be deleted", error);
    return { ok: false, error: "GENERIC" };
  }
}

/** The most boxes one press may delete. */
const MAX_BOXES = 200;

export type DeleteManyResult =
  | {
      ok: true;
      deleted: string[];
      failed: { barcode: string; error: DeleteBoxErrorCode | "GENERIC" }[];
    }
  | { ok: false; error: "NOT_ALLOWED" | "INVALID_INPUT" | "GENERIC" };

/**
 * Deletes several boxes from stock, one after another, each the same way as one box. A box that
 * cannot be deleted is reported and the others still go.
 */
export async function deleteInventoryBoxesAction(barcodes: string[]): Promise<DeleteManyResult> {
  try {
    const access = await assertPermission("inventory.delete");
    const list = [
      ...new Set(z.array(z.string().min(1).max(60)).min(1).max(MAX_BOXES).parse(barcodes)),
    ];
    const priority = getPriorityClient();
    const deleted: string[] = [];
    const failed: { barcode: string; error: DeleteBoxErrorCode | "GENERIC" }[] = [];
    for (const barcode of list) {
      try {
        await deleteBox(db, priority, barcode, access.actor);
        deleted.push(barcode);
      } catch (error) {
        if (!(error instanceof DeleteBoxError)) {
          console.error("[inventory] a box could not be deleted", barcode, error);
        }
        failed.push({ barcode, error: error instanceof DeleteBoxError ? error.code : "GENERIC" });
      }
    }
    if (deleted.length > 0) {
      revalidatePath("/inventory");
      revalidatePath("/receiving");
    }
    return { ok: true, deleted, failed };
  } catch (error) {
    if (error instanceof PermissionError) return { ok: false, error: "NOT_ALLOWED" };
    if (error instanceof z.ZodError) return { ok: false, error: "INVALID_INPUT" };
    console.error("[inventory] boxes could not be deleted", error);
    return { ok: false, error: "GENERIC" };
  }
}
