import { asc, desc, eq, inArray, or } from "drizzle-orm";
import { isShippingUnit, type ShippingUnit } from "../../lib/labels/shipping";
import { logFor, type Actor } from "../activity-log";
import type { Db } from "../db/connection";
import { driverSchedules, driverScheduleStops, shippingOrders } from "../db/schema";

/** A driver's deliveries for one day, built from the orders Priority sent. */

export const MAX_DRIVER_NAME = 80;
export const MAX_SCHEDULE_NOTES = 500;
export const MAX_SCHEDULE_STOPS = 200;
export const MAX_STOP_NOTE = 200;

export type ScheduleErrorCode = "NOT_FOUND" | "INVALID_INPUT" | "ORDER_GONE";

export class ScheduleError extends Error {
  constructor(public readonly code: ScheduleErrorCode) {
    super(code);
    this.name = "ScheduleError";
  }
}

export interface ScheduleStop {
  orderId: string;
  orderNumber: string;
  customerName: string;
  address: string;
  city: string;
  phone: string;
  /** Boxes or pallets from the last print of this order's labels; null before any print. */
  printedCount: number | null;
  printedUnit: ShippingUnit | null;
  /** The order's own notes, from Priority. */
  notes: string;
  /** The note typed for this delivery. */
  stopNote: string;
}

export interface DriverSchedule {
  id: string;
  scheduleDate: string;
  driverName: string;
  notes: string;
  stops: ScheduleStop[];
}

export interface ScheduleInput {
  /** Empty for a new schedule. */
  id?: string;
  scheduleDate: string;
  driverName: string;
  notes: string;
  /** In delivery order. */
  stops: { orderId: string; note: string }[];
}

/** A real calendar day written YYYY-MM-DD. */
export function isScheduleDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const LIST_LIMIT = 100;

/** The newest days first, each with its deliveries in order. */
export async function listSchedules(db: Db): Promise<DriverSchedule[]> {
  const schedules = await db
    .select()
    .from(driverSchedules)
    .orderBy(desc(driverSchedules.scheduleDate), desc(driverSchedules.createdAt))
    .limit(LIST_LIMIT);
  if (schedules.length === 0) return [];

  const stops = await db
    .select({
      scheduleId: driverScheduleStops.scheduleId,
      orderId: shippingOrders.id,
      orderNumber: shippingOrders.orderNumber,
      customerName: shippingOrders.customerName,
      address: shippingOrders.address,
      city: shippingOrders.city,
      phone: shippingOrders.phone,
      printedCount: shippingOrders.lastPrintedCount,
      printedUnit: shippingOrders.lastPrintedUnit,
      notes: shippingOrders.notes,
      stopNote: driverScheduleStops.note,
    })
    .from(driverScheduleStops)
    .innerJoin(shippingOrders, eq(driverScheduleStops.orderId, shippingOrders.id))
    .where(
      inArray(
        driverScheduleStops.scheduleId,
        schedules.map((schedule) => schedule.id),
      ),
    )
    .orderBy(asc(driverScheduleStops.position));

  return schedules.map((schedule) => ({
    id: schedule.id,
    scheduleDate: schedule.scheduleDate,
    driverName: schedule.driverName,
    notes: schedule.notes,
    stops: stops
      .filter((stop) => stop.scheduleId === schedule.id)
      .map((stop) => ({
        orderId: stop.orderId,
        orderNumber: stop.orderNumber,
        customerName: stop.customerName,
        address: stop.address,
        city: stop.city,
        phone: stop.phone,
        printedCount: stop.printedCount,
        printedUnit: isShippingUnit(stop.printedUnit) ? stop.printedUnit : null,
        notes: stop.notes,
        stopNote: stop.stopNote,
      })),
  }));
}

/**
 * Creates or replaces a schedule; its deliveries are saved in the order given. An order is on one
 * schedule at a time, so one that was on another schedule moves here. `moved` says how many did.
 */
export async function saveSchedule(
  db: Db,
  input: ScheduleInput,
  actor: Actor,
): Promise<{ id: string; moved: number }> {
  const driverName = input.driverName.trim();
  const notes = input.notes.trim();
  const stops = input.stops.map((stop) => ({ orderId: stop.orderId, note: stop.note.trim() }));
  const orderIds = stops.map((stop) => stop.orderId);
  if (
    stops.some((stop) => stop.note.length > MAX_STOP_NOTE) ||
    !isScheduleDate(input.scheduleDate) ||
    driverName.length === 0 ||
    driverName.length > MAX_DRIVER_NAME ||
    notes.length > MAX_SCHEDULE_NOTES ||
    orderIds.length === 0 ||
    orderIds.length > MAX_SCHEDULE_STOPS ||
    new Set(orderIds).size !== orderIds.length
  ) {
    throw new ScheduleError("INVALID_INPUT");
  }

  return db.transaction(async (tx) => {
    const found = await tx
      .select({ id: shippingOrders.id })
      .from(shippingOrders)
      .where(inArray(shippingOrders.id, orderIds));
    if (found.length !== orderIds.length) throw new ScheduleError("ORDER_GONE");

    const values = { scheduleDate: input.scheduleDate, driverName, notes };
    let id = input.id;
    if (id) {
      const [updated] = await tx
        .update(driverSchedules)
        .set(values)
        .where(eq(driverSchedules.id, id))
        .returning({ id: driverSchedules.id });
      if (!updated) throw new ScheduleError("NOT_FOUND");
    } else {
      const [created] = await tx
        .insert(driverSchedules)
        .values({ ...values, createdBy: actor.display })
        .returning({ id: driverSchedules.id });
      id = created.id;
    }
    const scheduleId = id;
    // This schedule's old lines go, and so do these orders' lines on any other schedule.
    const removed = await tx
      .delete(driverScheduleStops)
      .where(
        or(
          eq(driverScheduleStops.scheduleId, scheduleId),
          inArray(driverScheduleStops.orderId, orderIds),
        ),
      )
      .returning({ scheduleId: driverScheduleStops.scheduleId });
    const moved = removed.filter((stop) => stop.scheduleId !== scheduleId).length;
    await tx
      .insert(driverScheduleStops)
      .values(stops.map((stop, index) => ({ scheduleId, ...stop, position: index + 1 })));
    await logFor(
      actor,
      "shipping.scheduleSaved",
      {
        entityType: "driver_schedule",
        entityId: scheduleId,
        details: { driver: driverName, date: input.scheduleDate, stops: orderIds.length, moved },
      },
      tx as unknown as Db,
    );
    return { id: scheduleId, moved };
  });
}

export async function deleteSchedule(db: Db, id: string, actor: Actor): Promise<void> {
  const [row] = await db
    .delete(driverSchedules)
    .where(eq(driverSchedules.id, id))
    .returning({ driver: driverSchedules.driverName, date: driverSchedules.scheduleDate });
  if (!row) throw new ScheduleError("NOT_FOUND");
  await logFor(
    actor,
    "shipping.scheduleDeleted",
    {
      entityType: "driver_schedule",
      entityId: id,
      details: { driver: row.driver, date: row.date },
    },
    db,
  );
}
