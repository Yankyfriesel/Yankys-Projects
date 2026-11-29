"use client";

import {
  CalendarDays,
  GripVertical,
  Pencil,
  Plus,
  Printer,
  Search,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { DialogTitleBlock } from "@/components/dialog-parts";
import { printReport, ReportPrintSheet } from "@/components/report-print";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, todayIso } from "@/lib/i18n/format";
import type { DriverSchedule, ScheduleStop } from "@/server/shipping-labels/schedules";
import { deleteScheduleAction, saveScheduleAction, type ScheduleActionError } from "./actions";

const MAX_DRIVER_NAME = 80;
const MAX_NOTES = 500;
const MAX_STOP_NOTE = 200;
const NUMBER_SIGN = "#";
/** 297 mm on screen. */
const A4_WIDTH_PX = 1123;
/** How close to the top or bottom of the list a dragged line starts scrolling it. */
const DRAG_SCROLL_EDGE = 36;
const DRAG_SCROLL_STEP = 14;

/** The day of the week of a YYYY-MM-DD date, in the screen's language; empty for no date. */
function weekdayOf(date: string, locale: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return "";
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "he-IL", {
    weekday: "long",
    timeZone: "UTC",
  }).format(day);
}

export interface PickableOrder extends ScheduleStop {
  shipDate: string;
  isTest: boolean;
}

interface Draft {
  id?: string;
  scheduleDate: string;
  driverName: string;
  notes: string;
  orderIds: string[];
  /** The note of each delivery, by order. */
  stopNotes: Record<string, string>;
}

const newDraft = (): Draft => ({
  scheduleDate: todayIso(),
  driverName: "",
  notes: "",
  orderIds: [],
  stopNotes: {},
});

/** Saved schedules, the form that builds one, and the sheet that prints as a PDF. */
export function ScheduleScreen({
  orders,
  schedules,
  canEdit,
  canDelete,
}: {
  orders: PickableOrder[];
  schedules: DriverSchedule[];
  canEdit: boolean;
  canDelete: boolean;
}) {
  const t = useTranslations("shipping.schedule");
  const locale = useLocale();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [previewing, setPreviewing] = useState<DriverSchedule | null>(null);
  const [printing, setPrinting] = useState<DriverSchedule | null>(null);
  const [deleting, setDeleting] = useState<DriverSchedule | null>(null);

  // Once the sheet is on the page, open the print window. The title becomes the PDF's file name.
  useEffect(() => {
    if (!printing) return;
    const title = document.title;
    document.title = `${t("title")} ${printing.driverName} ${printing.scheduleDate}`;
    const frame = requestAnimationFrame(() =>
      printReport(() => {
        document.title = title;
        setPrinting(null);
        setPreviewing(null);
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [printing, t]);

  return (
    <div className="space-y-5">
      {draft ? (
        <ScheduleEditor
          key={draft.id ?? "new"}
          initial={draft}
          orders={orders}
          schedules={schedules}
          onClose={() => setDraft(null)}
          onPrint={setPreviewing}
        />
      ) : null}

      <Card className="gap-0 overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 className="font-semibold">{t("saved")}</h2>
          {canEdit && !draft ? (
            <Button data-testid="schedule-new" onClick={() => setDraft(newDraft())}>
              <Plus data-icon="inline-start" />
              {t("new")}
            </Button>
          ) : null}
        </div>
        {schedules.length === 0 ? (
          <div
            className="flex flex-col items-center gap-2 px-6 py-14 text-center"
            data-testid="schedule-empty"
          >
            <span className="grid size-11 place-items-center rounded-full bg-muted text-muted-foreground">
              <Truck className="size-5" />
            </span>
            <p className="font-medium">{t("empty")}</p>
            <p className="max-w-md text-sm text-muted-foreground">{t("emptyHint")}</p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {schedules.map((schedule) => (
              <li
                key={schedule.id}
                data-testid="schedule-row"
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium" dir="auto">
                    {schedule.driverName}
                  </p>
                  <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                    <CalendarDays aria-hidden className="size-3.5" />
                    <span>{weekdayOf(schedule.scheduleDate, locale)}</span>
                    <span dir="ltr" className="tabular-nums">
                      {formatDate(schedule.scheduleDate)}
                    </span>
                    <span>· {t("stops", { count: schedule.stops.length })}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    data-testid="schedule-print"
                    disabled={schedule.stops.length === 0}
                    onClick={() => setPreviewing(schedule)}
                  >
                    <Printer data-icon="inline-start" />
                    {t("print")}
                  </Button>
                  {canEdit ? (
                    <Button
                      size="sm"
                      variant="outline"
                      data-testid="schedule-edit"
                      onClick={() =>
                        setDraft({
                          id: schedule.id,
                          scheduleDate: schedule.scheduleDate,
                          driverName: schedule.driverName,
                          notes: schedule.notes,
                          orderIds: schedule.stops.map((stop) => stop.orderId),
                          stopNotes: Object.fromEntries(
                            schedule.stops.map((stop) => [stop.orderId, stop.stopNote]),
                          ),
                        })
                      }
                    >
                      <Pencil data-icon="inline-start" />
                      {t("edit")}
                    </Button>
                  ) : null}
                  {canDelete ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t("delete")}
                      onClick={() => setDeleting(schedule)}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <DeleteDialog schedule={deleting} onClose={() => setDeleting(null)} />
      <PreviewDialog
        schedule={previewing}
        busy={printing !== null}
        onClose={() => setPreviewing(null)}
        onPrint={() => setPrinting(previewing)}
      />
      {printing ? <ScheduleSheet schedule={printing} /> : null}
    </div>
  );
}

function ScheduleEditor({
  initial,
  orders,
  schedules,
  onClose,
  onPrint,
}: {
  initial: Draft;
  orders: PickableOrder[];
  schedules: DriverSchedule[];
  onClose: () => void;
  onPrint: (schedule: DriverSchedule) => void;
}) {
  const t = useTranslations("shipping.schedule");
  const locale = useLocale();
  const router = useRouter();
  const [form, setForm] = useState(initial);
  const [search, setSearch] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [failure, setFailure] = useState<ScheduleActionError | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const [pending, startTransition] = useTransition();

  // An order on another saved schedule says so: saving here moves it off that one.
  const elsewhere = useMemo(() => {
    const found = new Map<string, DriverSchedule>();
    for (const schedule of schedules) {
      if (schedule.id === initial.id) continue;
      for (const stop of schedule.stops) {
        if (!found.has(stop.orderId)) found.set(stop.orderId, schedule);
      }
    }
    return found;
  }, [schedules, initial.id]);

  // A saved stop whose order is past the newest 200 still needs its details here.
  const known = useMemo(() => {
    const all = new Map<string, ScheduleStop>();
    for (const schedule of schedules) {
      for (const stop of schedule.stops) all.set(stop.orderId, stop);
    }
    for (const order of orders) all.set(order.orderId, order);
    return all;
  }, [orders, schedules]);

  const stops = form.orderIds.flatMap((id) => {
    const stop = known.get(id);
    return stop ? [{ ...stop, stopNote: form.stopNotes[id] ?? "" }] : [];
  });
  const query = search.trim().toLowerCase();
  const available = orders.filter(
    (order) =>
      !form.orderIds.includes(order.orderId) &&
      (!query ||
        [order.orderNumber, order.customerName, order.city].some((text) =>
          text.toLowerCase().includes(query),
        )),
  );

  const driverMissing = form.driverName.trim() === "";
  const dateMissing = form.scheduleDate === "";
  const noStops = stops.length === 0;

  function moveTo(id: string, target: number) {
    setForm((current) => {
      const from = current.orderIds.indexOf(id);
      const to = Math.max(0, Math.min(current.orderIds.length - 1, target));
      if (from < 0 || from === to) return current;
      const next = [...current.orderIds];
      next.splice(from, 1);
      next.splice(to, 0, id);
      return { ...current, orderIds: next };
    });
  }

  // While a line is held, it follows the pointer (mouse or finger) up and down the list.
  useEffect(() => {
    if (!dragging) return;
    const follow = (event: PointerEvent) => {
      const list = listRef.current;
      if (!list) return;
      event.preventDefault();
      const box = list.getBoundingClientRect();
      if (event.clientY < box.top + DRAG_SCROLL_EDGE) list.scrollTop -= DRAG_SCROLL_STEP;
      else if (event.clientY > box.bottom - DRAG_SCROLL_EDGE) list.scrollTop += DRAG_SCROLL_STEP;
      const rows = [...list.children];
      const over = rows.findIndex((row) => event.clientY < row.getBoundingClientRect().bottom);
      moveTo(dragging, over === -1 ? rows.length - 1 : over);
    };
    const drop = () => setDragging(null);
    window.addEventListener("pointermove", follow, { passive: false });
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
    return () => {
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", drop);
      window.removeEventListener("pointercancel", drop);
    };
  }, [dragging]);

  function save(andPrint: boolean) {
    setSubmitted(true);
    setFailure(null);
    if (driverMissing || dateMissing || noStops) return;
    startTransition(async () => {
      const result = await saveScheduleAction({
        id: form.id,
        scheduleDate: form.scheduleDate,
        driverName: form.driverName,
        notes: form.notes,
        stops: stops.map((stop) => ({ orderId: stop.orderId, note: stop.stopNote })),
      });
      if (!result.ok) return setFailure(result.error);
      toast.success(result.moved > 0 ? t("movedToast", { count: result.moved }) : t("savedToast"));
      onClose();
      router.refresh();
      if (andPrint) {
        onPrint({
          id: result.id,
          scheduleDate: form.scheduleDate,
          driverName: form.driverName.trim(),
          notes: form.notes.trim(),
          stops,
        });
      }
    });
  }

  return (
    <Card className="gap-5 p-5" data-testid="schedule-editor">
      <h2 className="text-lg font-semibold">{initial.id ? t("editTitle") : t("newTitle")}</h2>
      {failure ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t(`errors.${failure}`)}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="schedule-date">{t("date")}</Label>
            <span className="text-sm font-semibold text-primary" data-testid="schedule-weekday">
              {weekdayOf(form.scheduleDate, locale)}
            </span>
          </div>
          <Input
            id="schedule-date"
            type="date"
            dir="ltr"
            value={form.scheduleDate}
            aria-invalid={submitted && dateMissing}
            onChange={(e) => setForm({ ...form, scheduleDate: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="schedule-driver">{t("driver")}</Label>
          <Input
            id="schedule-driver"
            dir="auto"
            autoComplete="off"
            maxLength={MAX_DRIVER_NAME}
            value={form.driverName}
            aria-invalid={submitted && driverMissing}
            onChange={(e) => setForm({ ...form, driverName: e.target.value })}
          />
          {submitted && driverMissing ? (
            <p role="alert" className="text-xs text-destructive">
              {t("driverMissing")}
            </p>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="schedule-notes">{t("notes")}</Label>
          <Input
            id="schedule-notes"
            dir="auto"
            autoComplete="off"
            maxLength={MAX_NOTES}
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="space-y-2">
          <h3 className="font-medium">{t("ordersTitle")}</h3>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label={t("searchLabel")}
              placeholder={t("searchPlaceholder")}
              className="ps-9"
              autoComplete="off"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {available.length === 0 ? (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t("noOrders")}
              </li>
            ) : null}
            {available.map((order) => {
              const other = elsewhere.get(order.orderId);
              return (
                <li
                  key={order.orderId}
                  data-testid="schedule-available"
                  className="flex items-center justify-between gap-2 px-3 py-2"
                >
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">
                      <span dir="ltr" className="font-mono">
                        {order.orderNumber}
                      </span>
                      <span dir="auto"> · {order.customerName || "—"}</span>
                    </p>
                    <p className="text-xs text-muted-foreground" dir="auto">
                      {[order.city, order.shipDate].filter(Boolean).join(" · ") || "—"}
                    </p>
                    {other ? (
                      <Badge variant="warning" className="mt-1">
                        {t("alreadyOn", {
                          driver: other.driverName,
                          date: formatDate(other.scheduleDate),
                        })}
                      </Badge>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={t("add", { order: order.orderNumber })}
                    onClick={() =>
                      setForm((current) => ({
                        ...current,
                        orderIds: [...current.orderIds, order.orderId],
                      }))
                    }
                  >
                    <Plus aria-hidden />
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="space-y-2">
          <h3 className="font-medium">
            {t("routeTitle")} ({stops.length})
          </h3>
          {submitted && noStops ? (
            <p role="alert" className="text-xs text-destructive">
              {t("stopsMissing")}
            </p>
          ) : null}
          <ol
            ref={listRef}
            className="max-h-[32rem] divide-y divide-border overflow-y-auto rounded-lg border border-border"
          >
            {stops.length === 0 ? (
              <li className="px-3 py-6 text-center text-sm text-muted-foreground">
                {t("routeEmpty")}
              </li>
            ) : null}
            {stops.map((stop, index) => (
              <li
                key={stop.orderId}
                data-testid="schedule-stop"
                data-dragging={dragging === stop.orderId ? "true" : undefined}
                className="flex items-center gap-2 bg-card px-2 py-2 data-[dragging=true]:relative data-[dragging=true]:z-10 data-[dragging=true]:bg-muted data-[dragging=true]:shadow-card"
              >
                <button
                  type="button"
                  data-testid="schedule-drag"
                  aria-label={t("drag", { order: stop.orderNumber })}
                  className="grid h-11 w-8 shrink-0 cursor-grab touch-none place-items-center rounded-md text-muted-foreground hover:bg-muted active:cursor-grabbing"
                  onPointerDown={(event) => {
                    event.preventDefault();
                    setDragging(stop.orderId);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    event.preventDefault();
                    moveTo(stop.orderId, index + (event.key === "ArrowUp" ? -1 : 1));
                  }}
                >
                  <GripVertical aria-hidden className="size-5" />
                </button>
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-sm font-semibold tabular-nums">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p className="font-medium">
                    <span dir="ltr" className="font-mono">
                      {stop.orderNumber}
                    </span>
                    <span dir="auto"> · {stop.customerName || "—"}</span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground" dir="auto">
                    {[stop.address, stop.city].filter(Boolean).join(", ") || "—"}
                    {" · "}
                    {stop.printedCount && stop.printedUnit
                      ? t(`quantity.${stop.printedUnit}`, { count: stop.printedCount })
                      : t("notPrinted")}
                  </p>
                  <Input
                    dir="auto"
                    autoComplete="off"
                    maxLength={MAX_STOP_NOTE}
                    aria-label={t("stopNoteFor", { order: stop.orderNumber })}
                    placeholder={t("stopNote")}
                    value={stop.stopNote}
                    onChange={(event) => {
                      const note = event.target.value;
                      setForm((current) => ({
                        ...current,
                        stopNotes: { ...current.stopNotes, [stop.orderId]: note },
                      }));
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t("remove", { order: stop.orderNumber })}
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      orderIds: current.orderIds.filter((id) => id !== stop.orderId),
                    }))
                  }
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="flex flex-col-reverse justify-end gap-2 sm:flex-row">
        <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="schedule-save"
          onClick={() => save(false)}
          disabled={pending}
        >
          {t("save")}
        </Button>
        <Button
          type="button"
          data-testid="schedule-save-print"
          onClick={() => save(true)}
          disabled={pending}
        >
          <Printer data-icon="inline-start" />
          {t("savePrint")}
        </Button>
      </div>
    </Card>
  );
}

/** The list on a sheet of A4 across, shrunk to fit the window, before anything is printed. */
function PreviewDialog({
  schedule,
  busy,
  onClose,
  onPrint,
}: {
  schedule: DriverSchedule | null;
  busy: boolean;
  onClose: () => void;
  onPrint: () => void;
}) {
  const t = useTranslations("shipping.schedule");
  const locale = useLocale();
  const [zoom, setZoom] = useState(1);
  const observer = useRef<ResizeObserver | null>(null);

  const measure = useCallback((frame: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!frame) return;
    const fit = () => setZoom(Math.min(1, (frame.clientWidth - 16) / A4_WIDTH_PX));
    fit();
    observer.current = new ResizeObserver(fit);
    observer.current.observe(frame);
  }, []);

  return (
    <Dialog
      open={schedule !== null}
      onOpenChange={(next) => (next || busy ? undefined : onClose())}
    >
      <DialogContent className="max-h-[94vh] overflow-y-auto sm:max-w-6xl">
        {schedule ? (
          <>
            <DialogTitleBlock
              icon={<Printer />}
              title={t("previewTitle")}
              description={t("previewHint")}
            />
            <div ref={measure} className="overflow-hidden rounded-lg bg-muted p-2">
              <div
                data-testid="schedule-preview"
                dir={locale === "en" ? "ltr" : "rtl"}
                className="mx-auto bg-white text-black shadow-card"
                style={{
                  zoom,
                  width: "297mm",
                  minHeight: "210mm",
                  padding: "10mm",
                  boxSizing: "border-box",
                }}
              >
                <SheetBody schedule={schedule} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={busy}>
                {t("close")}
              </Button>
              <Button onClick={onPrint} disabled={busy} data-testid="schedule-print-now">
                <Printer data-icon="inline-start" />
                {t("printNow")}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** What is sent to the printer: the same sheet as the preview. */
function ScheduleSheet({ schedule }: { schedule: DriverSchedule }) {
  const locale = useLocale();
  return (
    <ReportPrintSheet dir={locale === "en" ? "ltr" : "rtl"}>
      <SheetBody schedule={schedule} />
    </ReportPrintSheet>
  );
}

/** The page the driver takes: A4 across, one line for each delivery. */
function SheetBody({ schedule }: { schedule: DriverSchedule }) {
  const t = useTranslations("shipping.schedule");
  const locale = useLocale();
  const cell = "border border-neutral-500 px-2 py-1.5 text-start align-top";
  const totalOf = (unit: "box" | "pallet") =>
    schedule.stops.reduce(
      (sum, stop) => sum + (stop.printedUnit === unit ? (stop.printedCount ?? 0) : 0),
      0,
    );
  const totals = (["box", "pallet"] as const)
    .filter((unit) => totalOf(unit) > 0)
    .map((unit) => t(`quantity.${unit}`, { count: totalOf(unit) }));
  return (
    <>
      <div style={{ fontSize: "10pt", fontFamily: "inherit" }} data-testid="schedule-sheet">
        <h1 style={{ fontSize: "17pt", fontWeight: 700 }}>{t("sheetTitle")}</h1>
        <p style={{ fontSize: "12pt", margin: "2mm 0" }}>
          <b>{t("driver")}:</b> <bdi>{schedule.driverName}</bdi> &nbsp;·&nbsp; <b>{t("date")}:</b>{" "}
          <bdi>{weekdayOf(schedule.scheduleDate, locale)}</bdi>{" "}
          <bdi>{formatDate(schedule.scheduleDate)}</bdi> &nbsp;·&nbsp;{" "}
          {t("stops", { count: schedule.stops.length })}
          {totals.length > 0 ? ` · ${totals.join(", ")}` : ""}
        </p>
        {schedule.notes ? (
          <p style={{ margin: "0 0 2mm" }}>
            <b>{t("notes")}:</b> <bdi>{schedule.notes}</bdi>
          </p>
        ) : null}
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ background: "#eeeeee" }}>
              <th className={cell} style={{ width: "7mm" }}>
                {NUMBER_SIGN}
              </th>
              <th className={cell}>{t("columns.order")}</th>
              <th className={cell}>{t("columns.customer")}</th>
              <th className={cell}>{t("columns.address")}</th>
              <th className={cell}>{t("columns.phone")}</th>
              <th className={cell} style={{ width: "24mm" }}>
                {t("columns.quantity")}
              </th>
              <th className={cell}>{t("columns.notes")}</th>
            </tr>
          </thead>
          <tbody>
            {schedule.stops.map((stop, index) => (
              <tr key={stop.orderId} data-testid="schedule-sheet-row">
                <td className={cell}>{index + 1}</td>
                <td className={cell} dir="ltr">
                  {stop.orderNumber}
                </td>
                <td className={cell} dir="auto">
                  {stop.customerName || "—"}
                </td>
                <td className={cell} dir="auto">
                  {[stop.address, stop.city].filter(Boolean).join(", ") || "—"}
                </td>
                <td className={cell} dir="ltr">
                  {stop.phone || "—"}
                </td>
                <td className={cell} style={{ fontWeight: 700 }}>
                  {stop.printedCount && stop.printedUnit
                    ? t(`quantity.${stop.printedUnit}`, { count: stop.printedCount })
                    : "—"}
                </td>
                <td className={cell} dir="auto">
                  {stop.stopNote ? <div style={{ fontWeight: 700 }}>{stop.stopNote}</div> : null}
                  {stop.notes ? <div>{stop.notes}</div> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function DeleteDialog({
  schedule,
  onClose,
}: {
  schedule: DriverSchedule | null;
  onClose: () => void;
}) {
  const t = useTranslations("shipping.schedule");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function remove() {
    if (!schedule) return;
    startTransition(async () => {
      const result = await deleteScheduleAction(schedule.id);
      if (!result.ok) return void toast.error(t(`errors.${result.error}`));
      toast.success(t("deletedToast"));
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog
      open={schedule !== null}
      onOpenChange={(next) => (next || pending ? undefined : onClose())}
    >
      <DialogContent className="sm:max-w-md">
        {schedule ? (
          <>
            <DialogTitleBlock
              icon={<Trash2 />}
              title={t("confirmDelete.title")}
              description={t("confirmDelete.body", {
                driver: schedule.driverName,
                date: formatDate(schedule.scheduleDate),
              })}
            />
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                {t("cancel")}
              </Button>
              <Button variant="destructive" onClick={remove} disabled={pending}>
                {t("delete")}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
