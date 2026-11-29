"use client";

import {
  CalendarDays,
  Clock,
  CloudOff,
  Keyboard,
  LayoutGrid,
  Pin,
  Printer,
  QrCode,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";
import { LabelPrintSheet, printLabelSheet } from "@/components/labels/label-print";
import { RealScale, type ScaleState } from "@/components/scale/real-scale";
import { SimulatedScale, parseWeight, useStable } from "@/components/scale/simulated-scale";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatPackingWeight, formatWeight, todayIso } from "@/lib/i18n/format";
import { buildItemLabelQr, parseItemLabelQr, parseShortItemLabelQr } from "@/lib/labels/codes";
import { addDays } from "@/lib/barcodes";
import { checkItemLabelInput, parseIsoDate } from "@/lib/labels/item-label";
import { netWeight } from "@/lib/packaging";
import { cn } from "@/lib/utils";
import type { PriorityItem } from "@/server/priority/types";
import type { PrintJobData } from "../catalog/actions";
import { ItemPicker } from "./item-picker";
import { TodayList, type TodayRow } from "./today-list";
import {
  lookupItemLabelAction,
  receiveBoxAction,
  reprintBoxAction,
  type ReceiveErrorCode,
  type ReceiveResult,
} from "./actions";

/** The items as Priority has them, so hand entry can show them the way the catalog does. */
export type ScreenItem = PriorityItem;

/** A carton a box can be packed in, with what it weighs (kept in the system settings). */
export interface PackingInfo {
  id: string;
  name: string;
  weightKg: number;
}

/** What a scan or a hand entry has filled in, shown to the worker before weighing. */
interface Pending {
  /** The QR text this box was scanned with (none when typed by hand). */
  qr?: string;
  itemNumber: string;
  certificateNo: string;
  slaughter: Date;
  production: Date;
  expiry: Date;
}

const AUTO_PRINT_AFTER_MS = 2000;
/** When the screen has been touched for this box: counted from the last touch. */
const AUTO_PRINT_AFTER_TOUCH_MS = 4000;
/** Below this the scale counts as empty: the box was taken off. */
const EMPTY_SCALE_KG = 0.1;
const AUTO_PRINT_KEY = "receiving.autoPrint";

/**
 * Goods receiving from production: scan the item label's QR code, put the box on the scale,
 * Enter saves the box and prints its label. The scale is simulated until phase 3.
 */
export function ReceivingScreen({
  items,
  cartons,
  defaultCarton,
  today,
  usingSavedCatalog,
  can,
}: {
  items: ScreenItem[];
  /** The cartons to choose from at the scale. */
  cartons: PackingInfo[];
  /** The carton every box starts with (set in the settings). */
  defaultCarton: string | null;
  /** Null when the user may not see today's list. */
  today: TodayRow[] | null;
  usingSavedCatalog: boolean;
  can: { manual: boolean; reprint: boolean; autoPrint: boolean; delete: boolean };
}) {
  const t = useTranslations("receiving");
  const [saving, startSaving] = useTransition();
  const scanRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  // On a wide screen, next to the list, the panel is never taller than what is left of the
  // screen under its top: before the page is scrolled it starts under the page title, and once
  // scrolled it stays at the top. The save button is then always on the screen.
  const besideList = Boolean(today);
  useEffect(() => {
    const panel = panelRef.current;
    if (!besideList || !panel) return;
    const wide = window.matchMedia("(min-width: 64rem)");
    const fit = () => {
      if (!wide.matches) return void (panel.style.maxHeight = "");
      // Once scrolled, the panel stays under the page header, which stays at the top too.
      const header =
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--page-header")) ||
        0;
      const top = Math.max(panel.getBoundingClientRect().top, header + 16);
      panel.style.maxHeight = `${Math.max(window.innerHeight - top - 16, 320)}px`;
    };
    fit();
    // A message over the panel moves it down without a scroll, so its size is watched as well.
    const watch = new ResizeObserver(fit);
    watch.observe(document.body);
    window.addEventListener("scroll", fit, { passive: true });
    window.addEventListener("resize", fit);
    wide.addEventListener("change", fit);
    return () => {
      watch.disconnect();
      window.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
      wide.removeEventListener("change", fit);
      panel.style.maxHeight = "";
    };
  }, [besideList]);
  const weightRef = useRef<HTMLInputElement>(null);

  const [scanText, setScanText] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [manual, setManual] = useState(false);
  const [weightText, setWeightText] = useState("");
  const [scaleState, setScaleState] = useState<ScaleState>("off");
  const [error, setError] = useState<ReceiveErrorCode | null>(null);
  /** What the scanner typed, when a scan was refused. */
  const [scanned, setScanned] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ name: string; weight: number; sent: string } | null>(null);
  const [job, setJob] = useState<PrintJobData | null>(null);
  const [autoPrint, setAutoPrint] = useState(false);
  // One automatic print per box on the scale: after a box is saved, the scale has to be emptied
  // (the box taken off) before the next one prints by itself.
  const [armed, setArmed] = useState(true);

  const stable = useStable(weightText);
  const weight = parseWeight(weightText);
  // The carton of the box being weighed: the default from the settings, unless another one was
  // chosen at the scale. A choice lasts for this box only, or, with "keep for this item", for
  // every box of the same item until a different item is scanned.
  const [cartonChoice, setCartonChoice] = useState<{ box: Pending; id: string } | null>(null);
  const [kept, setKept] = useState<{ itemNumber: string; id: string } | null>(null);
  const keptHere = pending && kept?.itemNumber === pending.itemNumber ? kept : null;
  const cartonId = !pending
    ? ""
    : cartonChoice?.box === pending
      ? cartonChoice.id
      : keptHere
        ? keptHere.id
        : (defaultCarton ?? "");
  // While the carton is being chosen on the screen, nothing prints by itself, for as long as it
  // takes: until a carton is chosen, or the list is left (a touch somewhere else). And while the
  // screen is being touched, the automatic print waits longer, counted from the last touch.
  const [choosing, setChoosing] = useState(false);
  const [touched, setTouched] = useState(0);
  useEffect(() => {
    const touch = () => setTouched((count) => count + 1);
    document.addEventListener("pointerdown", touch, true);
    return () => document.removeEventListener("pointerdown", touch, true);
  }, []);

  /** A new box to weigh: a carton kept for another item goes back to the default. */
  function begin(next: Pending) {
    if (kept && kept.itemNumber !== next.itemNumber) setKept(null);
    setPending(next);
  }

  function chooseCarton(id: string) {
    if (!pending) return;
    setCartonChoice({ box: pending, id });
    if (keptHere) setKept({ itemNumber: pending.itemNumber, id });
    setChoosing(false);
    // Back to the weight, so the next scan is not typed into the list.
    weightRef.current?.focus();
  }

  function keepCarton(on: boolean) {
    if (!pending) return;
    if (on) setKept({ itemNumber: pending.itemNumber, id: cartonId });
    else {
      setKept(null);
      // This box keeps the carton it has; the next one starts with the default.
      setCartonChoice({ box: pending, id: cartonId });
    }
    setChoosing(false);
    weightRef.current?.focus();
  }
  const pack = cartons.find((carton) => carton.id === cartonId) ?? null;
  const itemName = (number: string) => items.find((i) => i.itemNumber === number)?.name ?? number;

  // The switch is a convenience of this computer: it is remembered here.
  useEffect(() => {
    try {
      setAutoPrint(localStorage.getItem(AUTO_PRINT_KEY) === "1"); // eslint-disable-line react-hooks/set-state-in-effect
    } catch {
      /* storage can be blocked; the switch just starts off */
    }
  }, []);
  function changeAutoPrint(on: boolean) {
    setAutoPrint(on);
    try {
      localStorage.setItem(AUTO_PRINT_KEY, on ? "1" : "0");
    } catch {
      /* not remembered */
    }
  }

  // Once the server has saved the box, its label is on the page: open the print window.
  useEffect(() => {
    if (!job) return;
    printLabelSheet(job.widthMm, job.heightMm, () => {
      setJob(null);
      scanRef.current?.focus();
    });
  }, [job]);

  function accept(result: ReceiveResult, reprint: boolean) {
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setJob(result.job);
    if (!reprint) {
      setNotice({
        name: result.box.itemName,
        weight: result.box.weightKg,
        sent: result.box.sent,
      });
      setPending(null);
      setManual(false);
      setScanText("");
      // A connected scale keeps showing the box until it is taken off, so its reading stays and
      // nothing prints by itself until the scale has been empty. A typed weight is cleared for the next box.
      if (scaleState === "on") setArmed(false);
      else setWeightText("");
    }
  }

  function save() {
    if (saving || job) return;
    if (!pending) return setError("NOT_ITEM_QR");
    if (weight === null) return setError("INVALID_WEIGHT");
    setError(null);
    const base = { weightKg: weight, packagingTypeId: cartonId };
    startSaving(async () => {
      const result = await receiveBoxAction(
        manual
          ? {
              mode: "manual",
              itemNumber: pending.itemNumber,
              certificateNo: pending.certificateNo,
              slaughterDate: pending.slaughter.toISOString().slice(0, 10),
              productionDate: pending.production.toISOString().slice(0, 10),
              ...base,
            }
          : { mode: "scan", qr: pending.qr ?? scanText, ...base },
      );
      accept(result, false);
    });
  }

  // Automatic printing: the box is saved about two seconds after the weight stops changing.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });
  const scaleEmpty = weight === null || weight < EMPTY_SCALE_KG;
  useEffect(() => {
    if (scaleEmpty) setArmed(true); // eslint-disable-line react-hooks/set-state-in-effect
  }, [scaleEmpty]);
  // The touches since this box was scanned: none, and the label prints 2 seconds after the
  // weight settles; any, and it waits 4 seconds from the last touch.
  const [touchedFrom, setTouchedFrom] = useState<{ box: Pending | null; count: number }>({
    box: null,
    count: 0,
  });
  if (touchedFrom.box !== pending) setTouchedFrom({ box: pending, count: touched });
  const touchedThisBox = touchedFrom.box === pending && touched > touchedFrom.count;
  useEffect(() => {
    if (!autoPrint || !armed || !pending || weight === null || choosing) return;
    const wait = touchedThisBox ? AUTO_PRINT_AFTER_TOUCH_MS : AUTO_PRINT_AFTER_MS;
    const timer = setTimeout(() => saveRef.current(), wait);
    return () => clearTimeout(timer);
    // The carton and the touches are in the list so that each starts the wait again.
  }, [
    autoPrint,
    armed,
    pending,
    weight,
    weightText,
    choosing,
    cartonId,
    keptHere,
    touched,
    touchedThisBox,
  ]);

  async function scan(text: string) {
    // What the scanner typed, shown with a refusal so its cause can be read off the screen.
    const typed = text;
    const refuse = (code: ReceiveErrorCode) => {
      setError(code);
      setScanned(typed.replace(/[\u0000-\u001f\u007f]/g, "").trim());
      setScanText("");
    };
    // A label printed with the short code ("PL:1234") is looked up first; the full text it stands
    // for then goes the same way as a label that holds everything.
    if (parseShortItemLabelQr(text) !== null) {
      const found = await lookupItemLabelAction(text);
      if (!found.ok) return refuse(found.error);
      text = found.qr;
    }
    const qr = parseItemLabelQr(text);
    if (!qr) return refuse("NOT_ITEM_QR");
    const wanted = qr.itemNumber.toUpperCase();
    const item = items.find((i) => i.itemNumber.toUpperCase() === wanted);
    if (!item) return refuse("UNKNOWN_ITEM");
    setScanned(null);
    setError(null);
    setNotice(null);
    // What is saved is the QR text as the label printed it, with the catalog's item number.
    const clean = buildItemLabelQr({ ...qr, itemNumber: item.itemNumber });
    setScanText(clean);
    begin({
      qr: clean,
      itemNumber: item.itemNumber,
      certificateNo: qr.certificateNo,
      slaughter: qr.slaughterDate,
      production: qr.productionDate,
      expiry: qr.expiryDate,
    });
    weightRef.current?.focus();
  }

  // The scanner types into whatever has the focus. After a scan the focus moves to the weight,
  // and after a click it may be on the page: a scan typed there would be lost (or land in the
  // weight). So a letter typed outside the scan box starts a new scan in the scan box, replacing
  // what it held. Numbers still go to the weight, and the manual entry fields are left alone.
  useEffect(() => {
    function redirect(event: KeyboardEvent) {
      if (manual || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!/^[A-Za-zא-ת|]$/.test(event.key)) return;
      const box = scanRef.current;
      const target = event.target as HTMLElement | null;
      if (!box || target === box || document.querySelector("[role=dialog]")) return;
      const typing =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (typing && target !== weightRef.current) return;
      box.focus();
      box.select();
    }
    document.addEventListener("keydown", redirect, true);
    return () => document.removeEventListener("keydown", redirect, true);
  }, [manual]);

  function clear() {
    setPending(null);
    setScanText("");
    setManual(false);
    setError(null);
    scanRef.current?.focus();
  }

  function reprint(barcode: string) {
    startSaving(async () => accept(await reprintBoxAction(barcode), true));
  }

  return (
    <div className="space-y-5">
      {usingSavedCatalog ? (
        <Alert>
          <CloudOff aria-hidden />
          <AlertDescription>{t("savedCatalog")}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            {t(`errors.${error}`)}
            {scanned ? (
              <span className="mt-1 block text-xs" data-testid="scanned-text">
                {t("scannedText")}{" "}
                <span dir="ltr" className="font-mono break-all">
                  {scanned || "—"}
                </span>
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert role="status" data-testid="saved-notice">
          <AlertDescription>
            {t("saved", { name: notice.name, weight: formatWeight(notice.weight) })}
            {notice.sent !== "sent" ? ` ${t("willSend")}` : ""}
          </AlertDescription>
        </Alert>
      ) : null}

      <div
        className={cn(
          "grid items-start gap-5",
          today ? "lg:grid-cols-[minmax(0,30rem)_minmax(0,1fr)]" : "max-w-2xl",
        )}
      >
        {/* The box: scan, check what the label says, weigh, save and print. */}
        {/* On a wide screen it stays in place while the list beside it scrolls, and is never
            taller than the screen: the save button always shows, and only the middle scrolls if
            the screen is too short for it all. */}
        <form
          className={cn(
            today && "lg:sticky lg:top-[calc(var(--page-header,0px)+1rem)] lg:self-start",
          )}
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <Card
            ref={panelRef}
            className="flex flex-col gap-0 overflow-hidden p-0"
            data-testid="receiving-panel"
          >
            <div className="shrink-0 space-y-2 border-b border-border bg-muted/40 px-5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-lg font-semibold">{t("scanTitle")}</h2>
                {!pending && !manual && can.manual ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => setManual(true)}
                  >
                    <Keyboard data-icon="inline-start" />
                    {t("manualButton")}
                  </Button>
                ) : null}
              </div>
              {manual ? null : (
                <div className="space-y-1.5">
                  <Label htmlFor="scan-input" className="flex items-center gap-1.5 text-sm">
                    <QrCode className="size-4" aria-hidden />
                    {t("scanLabel")}
                  </Label>
                  <Input
                    id="scan-input"
                    ref={scanRef}
                    dir="ltr"
                    autoFocus
                    autoComplete="off"
                    className="h-12 bg-card text-base"
                    value={scanText}
                    placeholder={t("scanPlaceholder")}
                    onChange={(event) => setScanText(event.target.value)}
                    // A new scan replaces the last one instead of being added to its end.
                    onFocus={(event) => event.currentTarget.select()}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault(); // a scan is not a save
                      void scan(scanText);
                    }}
                  />
                </div>
              )}
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-3">
              {pending ? (
                <PendingSummary
                  pending={pending}
                  name={itemName(pending.itemNumber)}
                  shelfLifeDays={
                    items.find((i) => i.itemNumber === pending.itemNumber)?.shelfLifeDays ?? null
                  }
                />
              ) : manual ? (
                <ManualEntry items={items} onReady={begin} onCancel={clear} />
              ) : (
                <div className="flex items-center gap-3 rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                  <QrCode className="size-5 shrink-0" aria-hidden />
                  {t("waiting")}
                </div>
              )}

              <div className="space-y-2 border-t border-border pt-3">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <h2 className="font-serif text-lg font-semibold">{t("weighTitle")}</h2>
                  {cartons.length > 0 ? (
                    <CartonChoice
                      cartons={cartons}
                      value={cartonId}
                      disabled={!pending}
                      kept={keptHere !== null}
                      itemName={pending ? itemName(pending.itemNumber) : ""}
                      onChange={chooseCarton}
                      onKeep={keepCarton}
                      onChoosing={setChoosing}
                    />
                  ) : null}
                </div>
                <RealScale onWeight={setWeightText} onStateChange={setScaleState} />
                <SimulatedScale
                  text={weightText}
                  onChange={setWeightText}
                  stable={stable}
                  inputRef={weightRef}
                  live={scaleState === "on"}
                  below={pending || manual ? <RecordedWeight pack={pack} scaleKg={weight} /> : null}
                />
                {can.autoPrint ? (
                  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-border px-4 py-2 text-sm">
                    {t("autoPrint")}
                    <input
                      type="checkbox"
                      role="switch"
                      className="peer sr-only"
                      checked={autoPrint}
                      onChange={(event) => changeAutoPrint(event.target.checked)}
                    />
                    <span
                      aria-hidden
                      className="relative h-6 w-11 shrink-0 rounded-full bg-muted transition-colors peer-checked:bg-primary peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50 after:absolute after:start-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-card after:shadow after:transition-transform peer-checked:after:translate-x-5 rtl:peer-checked:after:-translate-x-5"
                    />
                  </label>
                ) : null}
                {autoPrint && armed && pending && choosing ? (
                  <p
                    data-testid="auto-print-held"
                    className="rounded-xl border border-gold/40 bg-gold-soft px-4 py-2 text-sm"
                  >
                    {t("autoPrintHeld")}
                  </p>
                ) : null}
                {autoPrint && !armed ? (
                  <p
                    data-testid="auto-print-wait"
                    className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm"
                  >
                    {t("autoPrintWaitEmpty")}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="shrink-0 space-y-1.5 border-t border-border bg-muted/40 px-4 py-2.5">
              <div className="flex items-center gap-2">
                {pending || manual ? (
                  <Button type="button" variant="ghost" onClick={clear}>
                    <RotateCcw data-icon="inline-start" />
                    {t("clear")}
                  </Button>
                ) : null}
                <Button
                  type="submit"
                  size="lg"
                  className="flex-1"
                  disabled={saving || job !== null || !pending || weight === null}
                >
                  <Printer data-icon="inline-start" />
                  {saving ? t("saving") : t("save")}
                </Button>
              </div>
              <p className="text-center text-xs text-muted-foreground">{t("enterHint")}</p>
            </div>
          </Card>
        </form>

        {today ? (
          <TodayList
            rows={today}
            canReprint={can.reprint}
            canDelete={can.delete}
            busy={saving || job !== null}
            onReprint={reprint}
          />
        ) : null}
      </div>

      {job ? <LabelPrintSheet job={job} /> : null}
    </div>
  );
}

/**
 * The weight that goes into stock, as large as the scale's own reading and right under it: the
 * scale's weight, less the packaging when the item has one (then the packaging is named).
 */
function RecordedWeight({ pack, scaleKg }: { pack: PackingInfo | null; scaleKg: number | null }) {
  const t = useTranslations("receiving");
  const packaging = useTranslations("receiving.packaging");
  const common = useTranslations("common");
  const taken = pack && pack.weightKg > 0 ? pack.weightKg : 0;
  const recorded = scaleKg === null ? null : netWeight(scaleKg, taken);
  return (
    <div
      data-testid={taken > 0 ? "packing-summary" : "recorded-box"}
      className="space-y-0.5 rounded-xl border-2 border-gold/50 bg-gold-soft px-4 py-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-xs font-semibold text-muted-foreground">{t("scale.recorded")}</p>
        {taken > 0 && pack ? (
          <p className="flex gap-3 text-xs text-muted-foreground">
            <span dir="auto">{packaging("carton", { name: pack.name })}</span>
            <span dir="ltr" className="tabular-nums">
              {packaging("taken", { weight: formatPackingWeight(taken), kg: common("kg") })}
            </span>
          </p>
        ) : null}
      </div>
      <span
        dir="ltr"
        data-testid="recorded-weight"
        className="block font-serif text-4xl font-semibold tabular-nums sm:text-5xl"
      >
        {recorded === null ? "—" : formatWeight(recorded)}{" "}
        <span className="ms-2 text-xl font-normal text-muted-foreground">{common("kg")}</span>
      </span>
    </div>
  );
}

/**
 * The carton of the box on the scale. It starts as the item's own (set in the catalog) and can be
 * changed for this one box; the catalog keeps its choice.
 */
function CartonChoice({
  cartons,
  value,
  disabled,
  kept,
  itemName,
  onChange,
  onKeep,
  onChoosing,
}: {
  cartons: PackingInfo[];
  value: string;
  disabled: boolean;
  /** Whether the carton stays for every box of this item. */
  kept: boolean;
  itemName: string;
  onChange: (id: string) => void;
  onKeep: (on: boolean) => void;
  /** True while the list or the button is being touched, so nothing prints meanwhile. */
  onChoosing: (on: boolean) => void;
}) {
  const t = useTranslations("receiving.packaging");
  const common = useTranslations("common");
  return (
    <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
      <Label htmlFor="receiving-carton" className="shrink-0 text-sm">
        {t("choose")}
      </Label>
      <select
        id="receiving-carton"
        data-testid="receiving-carton"
        value={value}
        disabled={disabled}
        onPointerDown={() => onChoosing(true)}
        onFocus={() => onChoosing(true)}
        onBlur={() => onChoosing(false)}
        onChange={(event) => onChange(event.target.value)}
        title={t("chooseHint")}
        className={cn(
          "h-9 w-full max-w-48 min-w-0 rounded-lg border bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60",
          kept ? "border-gold ring-1 ring-gold/40" : "border-input",
        )}
      >
        <option value="">{t("none")}</option>
        {cartons.map((carton) => (
          <option key={carton.id} value={carton.id}>
            {carton.name} · {formatPackingWeight(carton.weightKg)} {common("kg")}
          </option>
        ))}
      </select>
      <Button
        type="button"
        variant={kept ? "default" : "outline"}
        size="sm"
        className="shrink-0 px-2"
        disabled={disabled}
        aria-pressed={kept}
        data-testid="receiving-carton-keep"
        title={t("keepHint", { name: itemName })}
        onPointerDown={() => onChoosing(true)}
        onClick={() => onKeep(!kept)}
      >
        <Pin data-icon="inline-start" />
        {t("keep")}
      </Button>
    </div>
  );
}

/** The item the label belongs to and what the label says, read only. */
function PendingSummary({
  pending,
  name,
  shelfLifeDays,
}: {
  pending: Pending;
  name: string;
  shelfLifeDays: number | null;
}) {
  const t = useTranslations("receiving");
  return (
    <div data-testid="pending-summary" className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Badge variant="success">{t("facts.item")}</Badge>
          <p dir="auto" className="text-xl leading-tight font-semibold">
            {name}
          </p>
          <p dir="ltr" className="text-start font-mono text-xs text-muted-foreground">
            {pending.itemNumber}
          </p>
        </div>
        {shelfLifeDays ? (
          <span className="shrink-0 text-xs font-semibold text-destructive">
            {t("facts.shelfLife", { days: shelfLifeDays })}
          </span>
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Fact
          icon={<CalendarDays />}
          label={t("facts.slaughter")}
          value={formatDate(pending.slaughter)}
        />
        <Fact
          icon={<CalendarDays />}
          label={t("facts.production")}
          value={formatDate(pending.production)}
        />
        <Fact
          icon={<ShieldCheck />}
          label={t("facts.certificate")}
          value={pending.certificateNo}
          className="col-span-2 sm:col-span-1"
        />
        <div className="col-span-2 flex items-center justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-2 sm:col-span-3">
          <div>
            <dt className="text-xs font-semibold text-destructive">{t("facts.expiry")}</dt>
            <dd dir="ltr" className="text-start text-lg font-semibold tabular-nums">
              {formatDate(pending.expiry)}
            </dd>
          </div>
          <Clock className="size-5 text-destructive" aria-hidden />
        </div>
      </dl>
    </div>
  );
}

function Fact({
  icon,
  label,
  value,
  className,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  className?: string;
}) {
  return (
    <div className={cn("space-y-1", className)}>
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground [&_svg]:size-3.5">
        {icon}
        {label}
      </dt>
      <dd
        dir="ltr"
        className="rounded-lg border border-input bg-muted/30 px-3 py-1.5 text-start font-semibold tabular-nums"
      >
        {value}
      </dd>
    </div>
  );
}

/** Picking the item and typing the dates and certificate, for a box with no QR code. */
function ManualEntry({
  items,
  onReady,
  onCancel,
}: {
  items: ScreenItem[];
  onReady: (pending: Pending) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("receiving.manual");
  const catalog = useTranslations("catalog");
  // The catalog window opens at once: choosing the item is the first thing to do.
  const [picking, setPicking] = useState(true);
  const [itemNumber, setItemNumber] = useState("");
  const [slaughter, setSlaughter] = useState("");
  const [production, setProduction] = useState(todayIso());
  const [certificate, setCertificate] = useState("");
  const [problem, setProblem] = useState(false);

  const chosen = items.find((i) => i.itemNumber === itemNumber) ?? null;

  function use() {
    const item = items.find((i) => i.itemNumber === itemNumber);
    const input = {
      slaughterDate: slaughter,
      productionDate: production,
      certificateNo: certificate,
      copies: 1,
    };
    const slaughterDate = parseIsoDate(slaughter);
    const productionDate = parseIsoDate(production);
    if (!item || !slaughterDate || !productionDate || checkItemLabelInput(input).length > 0)
      return setProblem(true);
    setProblem(false);
    onReady({
      itemNumber: item.itemNumber,
      certificateNo: certificate.trim(),
      slaughter: slaughterDate,
      production: productionDate,
      expiry: addDays(slaughterDate, item.shelfLifeDays),
    });
  }

  return (
    <div className="space-y-3" data-testid="manual-entry">
      <div className="space-y-1.5">
        <p className="text-sm font-medium">{t("item")}</p>
        {chosen ? (
          <div
            className="flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 px-4 py-3"
            data-testid="manual-item"
          >
            <div className="min-w-0 space-y-1">
              <Badge variant="soft" className="max-w-full truncate text-[0.7rem]">
                <span dir="auto" className="truncate">
                  {chosen.category === "" ? catalog("uncategorized") : chosen.category}
                </span>
              </Badge>
              <p dir="auto" className="font-semibold">
                {chosen.name}
              </p>
              <p dir="ltr" className="text-start font-mono text-xs text-muted-foreground">
                {chosen.itemNumber}
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
              {t("change")}
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="outline"
            className="h-12 w-full"
            onClick={() => setPicking(true)}
          >
            <LayoutGrid data-icon="inline-start" />
            {t("pick")}
          </Button>
        )}
        <ItemPicker
          open={picking}
          items={items}
          onPick={(item) => {
            setItemNumber(item.itemNumber);
            setPicking(false);
          }}
          onClose={() => {
            setPicking(false);
            // Closing the window without an item goes back to scanning.
            if (!itemNumber) onCancel();
          }}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="manual-slaughter" className="text-sm">
            {t("slaughter")}
          </Label>
          <Input
            id="manual-slaughter"
            type="date"
            dir="ltr"
            value={slaughter}
            onChange={(event) => setSlaughter(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="manual-production" className="text-sm">
            {t("production")}
          </Label>
          <Input
            id="manual-production"
            type="date"
            dir="ltr"
            value={production}
            onChange={(event) => setProduction(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="manual-certificate" className="text-sm">
          {t("certificate")}
        </Label>
        <Input
          id="manual-certificate"
          dir="ltr"
          autoComplete="off"
          value={certificate}
          onChange={(event) => setCertificate(event.target.value)}
        />
      </div>
      {problem ? (
        <p role="alert" className="text-xs text-destructive">
          {t("problem")}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="button" onClick={use}>
          {t("use")}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          <RotateCcw data-icon="inline-start" />
          {t("back")}
        </Button>
      </div>
    </div>
  );
}
