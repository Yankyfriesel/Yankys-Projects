import { logFor, type Actor } from "../activity-log";
import type { Db } from "../db/connection";
import { readSetting, writeSetting } from "../settings";
import {
  DEFAULT_PRINT_RULES,
  MAX_ORDER_DIGITS,
  MAX_ORIGIN_CHARS,
  MAX_ORIGINS,
  MIN_ORDER_DIGITS,
  ORDER_PREFIX_PATTERN,
  type PrintRules,
} from "../../lib/labels/item-label";

/**
 * What the catalog's print window starts with: the country of origin last printed for each item
 * (shown again the next time, still changeable), and the label type chosen in advance for each
 * item category. Kept on the server, so every computer and phone starts the same way.
 */

const ORIGINS_KEY = "catalog.lastOriginByItem";
const LAYOUTS_KEY = "catalog.layoutByCategory";

/** Item number to the country of origin its labels were last printed with. */
export async function getLastOrigins(db: Db): Promise<Record<string, string>> {
  return (await readSetting<Record<string, string>>(db, ORIGINS_KEY))?.value ?? {};
}

/** Remembers the country each item was just printed with; nothing is written when none changed. */
export async function rememberOrigins(
  db: Db,
  printed: { itemNumber: string; origin: string }[],
  actor: Actor,
): Promise<void> {
  const current = await getLastOrigins(db);
  const next = { ...current };
  for (const { itemNumber, origin } of printed) if (origin) next[itemNumber] = origin;
  if (printed.every(({ itemNumber }) => next[itemNumber] === current[itemNumber])) return;
  await writeSetting(db, ORIGINS_KEY, next, actor.id);
}

/** Category text to the id of the item label layout its items print with by default. */
export async function getCategoryLayouts(db: Db): Promise<Record<string, string>> {
  return (await readSetting<Record<string, string>>(db, LAYOUTS_KEY))?.value ?? {};
}

/** Sets (or with null clears) the label type a category's items start with in the print window. */
export async function setCategoryLayout(
  db: Db,
  category: string,
  layoutId: string | null,
  actor: Actor,
): Promise<void> {
  const current = await getCategoryLayouts(db);
  const next = { ...current };
  if (layoutId) next[category] = layoutId;
  else delete next[category];
  await writeSetting(db, LAYOUTS_KEY, next, actor.id);
  await logFor(
    actor,
    "settings.categoryLayoutChanged",
    {
      entityType: "settings",
      entityId: LAYOUTS_KEY,
      details: { category, from: current[category] ?? null, to: layoutId },
    },
    db,
  );
}

const RULES_KEY = "catalog.printRules";

export class PrintRulesError extends Error {
  constructor(public readonly code: "INVALID_PREFIX" | "INVALID_DIGITS" | "INVALID_ORIGINS") {
    super(code);
    this.name = "PrintRulesError";
  }
}

/** The order number's start and digits, and the countries of origin to choose from. */
export async function getPrintRules(db: Db): Promise<PrintRules> {
  const stored = (await readSetting<Partial<PrintRules>>(db, RULES_KEY))?.value ?? {};
  return { ...DEFAULT_PRINT_RULES, ...stored };
}

/**
 * Changes the rules. The start is capital letters and digits (written as typed, in capitals), the
 * digits are 1 to 10, and the countries are 1 to 30 different names of up to 40 characters.
 */
export async function setPrintRules(db: Db, rules: PrintRules, actor: Actor): Promise<PrintRules> {
  const orderPrefix = rules.orderPrefix.trim().toUpperCase();
  if (!ORDER_PREFIX_PATTERN.test(orderPrefix)) throw new PrintRulesError("INVALID_PREFIX");
  if (
    !Number.isInteger(rules.orderDigits) ||
    rules.orderDigits < MIN_ORDER_DIGITS ||
    rules.orderDigits > MAX_ORDER_DIGITS
  )
    throw new PrintRulesError("INVALID_DIGITS");
  const origins = [...new Set(rules.origins.map((origin) => origin.trim()).filter(Boolean))];
  if (
    origins.length === 0 ||
    origins.length > MAX_ORIGINS ||
    origins.some((origin) => origin.length > MAX_ORIGIN_CHARS)
  )
    throw new PrintRulesError("INVALID_ORIGINS");

  const before = await getPrintRules(db);
  const next: PrintRules = { orderPrefix, orderDigits: rules.orderDigits, origins };
  await writeSetting(db, RULES_KEY, next, actor.id);
  await logFor(
    actor,
    "settings.printRulesChanged",
    { entityType: "settings", entityId: RULES_KEY, details: { from: before, to: next } },
    db,
  );
  return next;
}
