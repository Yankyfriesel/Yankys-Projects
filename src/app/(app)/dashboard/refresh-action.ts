"use server";

import { getAccess } from "@/server/permissions";
import { forgetPriorityAnswers } from "@/server/priority";

/** The refresh button: the next drawing of the page asks Priority itself, not the kept answer. */
export async function refreshPriorityAction(): Promise<void> {
  await getAccess();
  forgetPriorityAnswers();
}
