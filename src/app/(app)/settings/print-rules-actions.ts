"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/server/db";
import { assertPermission, PermissionError } from "@/server/permissions";
import { PrintRulesError, setPrintRules } from "@/server/print-choices";

export type PrintRulesResult =
  | { ok: true }
  | {
      ok: false;
      error: "INVALID_PREFIX" | "INVALID_DIGITS" | "INVALID_ORIGINS" | "NOT_ALLOWED" | "GENERIC";
    };

/** Saves the order number's start and digits and the countries of origin. Needs "labels.edit". */
export async function savePrintRulesAction(input: {
  orderPrefix: string;
  orderDigits: number;
  origins: string[];
}): Promise<PrintRulesResult> {
  try {
    const access = await assertPermission("settings.labels.edit");
    const data = z
      .object({
        orderPrefix: z.string().max(40),
        orderDigits: z.number(),
        origins: z.array(z.string().max(100)).max(100),
      })
      .parse(input);
    await setPrintRules(db, data, access.actor);
    revalidatePath("/settings");
    revalidatePath("/catalog");
    return { ok: true };
  } catch (error) {
    if (error instanceof PermissionError) return { ok: false, error: "NOT_ALLOWED" };
    if (error instanceof PrintRulesError) return { ok: false, error: error.code };
    if (error instanceof z.ZodError) return { ok: false, error: "INVALID_ORIGINS" };
    console.error("[settings] saving the print rules failed", error);
    return { ok: false, error: "GENERIC" };
  }
}
