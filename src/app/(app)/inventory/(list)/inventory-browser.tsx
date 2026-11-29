"use client";

import {
  AlertTriangle,
  Boxes,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  FilterX,
  ListChecks,
  Package,
  Search,
  SlidersHorizontal,
  Trash2,
  Warehouse,
} from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { LabelPrintSheet, printLabelSheet } from "@/components/labels/label-print";
import { ArrangeBar, ArrangeSlot, useRoomArranger } from "@/components/room-arranger";
import { ReportPrintSheet, printReport } from "@/components/report-print";
import { SendReportButton } from "@/components/send-report";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DialogTitleBlock } from "@/components/dialog-parts";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatInteger, formatWeight } from "@/lib/i18n/format";
import {
  NO_FILTERS,
  filterRows,
  groupByItem,
  hasFilters,
  stockCategories,
  totals,
  type InventoryFilters,
  type InventoryRow,
  type ItemGroup,
  type StatusFilter,
} from "@/lib/inventory";
import { cn } from "@/lib/utils";
import type { PrintJobData } from "../../catalog/actions";
import { BUILD_PARAM, setBuilding } from "./build-pallet-button";
import { PalletBuilder } from "./pallet-builder";
import { createPalletAction } from "../pallets/actions";
import { downloadInventoryExcel } from "./export-excel";
import { deleteInventoryBoxAction, deleteInventoryBoxesAction } from "./actions";

const PAGE = 100;
const SELECT_CLASS =
  "h-11 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const STATUSES: StatusFilter[] = ["all", "attention", "expired", "soon", "valid"];
/** From this width the items and the chosen item's boxes stand side by side. */
const WIDE = "(min-width: 1024px)";

/** True on screens wide enough for two columns. Starts wide, like the server render. */
function useWide(): boolean {
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/**
 * The stock in three steps: the storage rooms on top, the items of the chosen room, and the
 * boxes of the chosen item. The search and the other filters narrow all three. Read only.
 * Every box is on the page already, so choosing and filtering are instant.
 */
export function InventoryBrowser({
  rows,
  warehouses,
  canArrange,
  today,
  can,
}: {
  rows: InventoryRow[];
  warehouses: { code: string; name: string }[];
  /** Whether this person may arrange the order of the storage rooms. */
  canArrange: boolean;
  today: string;
  can: {
    filters: boolean;
    export: boolean;
    pallets: boolean;
    palletsScan: boolean;
    delete: boolean;
  };
}) {
  const t = useTranslations("inventory");
  const [deleting, setDeleting] = useState<InventoryRow | null>(null);
  // Choosing several boxes to delete together: whether the ticks are shown, which are ticked and
  // whether the question before deleting them is open.
  const [choosing, setChoosing] = useState(false);
  const [toDelete, setToDelete] = useState<Set<string>>(new Set());
  const [askMany, setAskMany] = useState(false);
  const common = useTranslations("common");
  const locale = useLocale();
  const wide = useWide();
  const [filters, setFilters] = useState<InventoryFilters>(NO_FILTERS);
  const [chosenItem, setChosenItem] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [printing, setPrinting] = useState(false);
  // Boxes ticked to make a pallet of, and the pallet label that is being printed.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // The ticks and the scan box are there only while a pallet is being built (opened by the
  // "Build a pallet" button at the top of the screen).
  const params = useSearchParams();
  const building = (can.pallets || can.palletsScan) && params.get(BUILD_PARAM) === "1";
  const [palletJob, setPalletJob] = useState<PrintJobData | null>(null);
  const [making, startMaking] = useTransition();
  const palletErrors = useTranslations("pallets.errors");
  const pallets = useTranslations("pallets.create");

  useEffect(() => {
    if (!palletJob) return;
    printLabelSheet(palletJob.widthMm, palletJob.heightMm, () => setPalletJob(null));
  }, [palletJob]);

  function toggle(barcode: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(barcode)) next.delete(barcode);
      else next.add(barcode);
      return next;
    });
  }

  function addScanned(barcode: string) {
    setSelected((current) => new Set(current).add(barcode));
  }

  function makePallet() {
    const barcodes = [...selected];
    startMaking(async () => {
      // Boxes that were only scanned need only the scan permission; ticking needs the other one.
      const result = await createPalletAction(barcodes, can.pallets ? "select" : "scan");
      if (!result.ok) return void toast.error(palletErrors(result.error));
      setSelected(new Set());
      setBuilding(false);
      setPalletJob(result.job);
      toast.success(pallets("made", { number: result.number, count: result.boxes }));
    });
  }

  const filtered = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const categories = useMemo(() => stockCategories(rows), [rows]);
  const sums = useMemo(() => totals(filtered), [filtered]);
  const groups = useMemo(() => groupByItem(filtered), [filtered]);

  // Each room with its whole stock, whatever the other filters say, in the order set by hand.
  const arranger = useRoomArranger(warehouses.map((w) => w.code));
  const rooms = useMemo(() => {
    const byCode = new Map(warehouses.map((w) => [w.code, w]));
    return arranger.order.flatMap((code) => {
      const w = byCode.get(code);
      return w ? [{ ...w, sums: totals(rows.filter((row) => row.warehouseCode === w.code)) }] : [];
    });
  }, [rows, warehouses, arranger.order]);

  // On wide screens one item is always open; on phones only the one tapped.
  const openItem =
    groups.find((group) => group.itemNumber === chosenItem)?.itemNumber ??
    (wide ? (groups[0]?.itemNumber ?? null) : null);
  const openGroup = groups.find((group) => group.itemNumber === openItem) ?? null;

  function change<K extends keyof InventoryFilters>(key: K, value: InventoryFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
    setShown(PAGE);
  }

  function choose(itemNumber: string) {
    setChosenItem(!wide && openItem === itemNumber ? null : itemNumber);
    setShown(PAGE);
  }

  const statusWord = (status: InventoryRow["status"]) => t(`status.${status}`);

  async function excel() {
    try {
      await downloadInventoryExcel(
        filtered,
        {
          sheet: t("title"),
          columns: {
            itemNumber: t("columns.itemNumber"),
            item: t("columns.item"),
            category: t("columns.category"),
            warehouse: t("columns.warehouse"),
            barcode: t("columns.barcode"),
            weight: t("columns.weight"),
            slaughter: t("columns.slaughter"),
            expiry: t("columns.expiry"),
            daysLeft: t("columns.daysLeft"),
            entered: t("columns.entered"),
            status: t("columns.status"),
          },
          summary: {
            title: t("report.itemsTitle"),
            boxesTitle: t("report.boxesTitle"),
            boxes: t("report.boxes"),
            total: t("report.total"),
          },
          status: {
            valid: statusWord("valid"),
            soon: statusWord("soon"),
            expired: statusWord("expired"),
          },
        },
        locale === "he",
        `inventory-${today}.xlsx`,
      );
    } catch (error) {
      console.error("[inventory] the Excel file could not be made", error);
      toast.error(t("exportFailed"));
    }
  }

  function pdf() {
    setPrinting(true);
    // Let the report reach the page, then open the print window (choose "Save as PDF" in it).
    requestAnimationFrame(() => printReport(() => setPrinting(false)));
  }

  const moreFilters =
    filters.barcode ||
    filters.expiryFrom ||
    filters.expiryTo ||
    filters.enteredFrom ||
    filters.enteredTo;

  const details = openGroup ? (
    <ItemDetails
      group={openGroup}
      showRoom={!filters.warehouse}
      shown={shown}
      onMore={() => setShown((n) => n + PAGE)}
      pick={
        can.pallets && building
          ? { selected, toggle, label: (b) => pallets("pick", { barcode: b }) }
          : null
      }
      onDelete={can.delete && !building && !choosing ? setDeleting : null}
      chooser={
        can.delete && !building
          ? {
              on: choosing,
              selected: toDelete,
              toggle: (barcode) =>
                setToDelete((current) => {
                  const next = new Set(current);
                  if (next.has(barcode)) next.delete(barcode);
                  else next.add(barcode);
                  return next;
                }),
              setMany: (barcodes, on) =>
                setToDelete((current) => {
                  const next = new Set(current);
                  for (const barcode of barcodes) {
                    if (on) next.add(barcode);
                    else next.delete(barcode);
                  }
                  return next;
                }),
              start: () => setChoosing(true),
              stop: () => {
                setChoosing(false);
                setToDelete(new Set());
              },
              ask: () => setAskMany(true),
              chosenKg: rows
                .filter((row) => toDelete.has(row.barcode))
                .reduce((sum, row) => sum + row.weightKg, 0),
            }
          : null
      }
    />
  ) : null;

  return (
    <div className="space-y-5">
      {canArrange && warehouses.length > 1 ? <ArrangeBar arranger={arranger} /> : null}
      {/* The storage rooms: choosing one shows only its items. */}
      <div
        // On a wide screen all the rooms stand in one line, side by side.
        className="rise grid gap-3 sm:grid-cols-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none"
        style={{ "--i": 1 } as React.CSSProperties}
        data-testid="room-cards"
      >
        <RoomCard
          name={t("rooms.all")}
          sums={totals(rows)}
          active={filters.warehouse === ""}
          onClick={() => change("warehouse", "")}
          icon={<Boxes className="size-5" />}
        />
        {rooms.map((room) => (
          <ArrangeSlot key={room.code} arranger={arranger} code={room.code} name={room.name}>
            <RoomCard
              name={room.name}
              code={room.code}
              sums={room.sums}
              active={filters.warehouse === room.code}
              onClick={() => (arranger.editing ? undefined : change("warehouse", room.code))}
              icon={<Warehouse className="size-5" />}
            />
          </ArrangeSlot>
        ))}
      </div>

      {/* Search and filters, the totals of what they show, and the exports. */}
      <Card className="rise gap-0 p-0" style={{ "--i": 2 } as React.CSSProperties}>
        <div className="flex flex-wrap items-center gap-3 p-4">
          {can.filters ? (
            <>
              <div className="relative min-w-56 flex-1">
                <Label htmlFor="inv-item" className="sr-only">
                  {t("filters.item")}
                </Label>
                <Search
                  aria-hidden
                  className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  id="inv-item"
                  type="search"
                  autoComplete="off"
                  className="ps-10"
                  placeholder={t("filters.itemPlaceholder")}
                  value={filters.item}
                  onChange={(event) => change("item", event.target.value)}
                />
              </div>
              <div className="w-full sm:w-52">
                <Label htmlFor="inv-category" className="sr-only">
                  {t("filters.category")}
                </Label>
                <select
                  id="inv-category"
                  className={SELECT_CLASS}
                  value={filters.category}
                  onChange={(event) => change("category", event.target.value)}
                >
                  <option value="">{t("filters.allCategories")}</option>
                  {categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                  {/* A category chosen before its last box left stays shown, so it can be cleared. */}
                  {filters.category && !categories.includes(filters.category) ? (
                    <option value={filters.category}>{filters.category}</option>
                  ) : null}
                </select>
              </div>
              <div className="w-full sm:w-52">
                <Label htmlFor="inv-status" className="sr-only">
                  {t("filters.status")}
                </Label>
                <select
                  id="inv-status"
                  className={SELECT_CLASS}
                  value={filters.status}
                  onChange={(event) => change("status", event.target.value as StatusFilter)}
                >
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {t(`filters.statuses.${status}`)}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : null}
          {can.export ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={excel}
                disabled={filtered.length === 0}
              >
                <FileSpreadsheet data-icon="inline-start" />
                {t("export.excel")}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={pdf}
                disabled={filtered.length === 0 || printing}
              >
                <FileText data-icon="inline-start" />
                {t("export.pdf")}
              </Button>
              <SendReportButton
                kind="inventory"
                barcodes={hasFilters(filters) ? filtered.map((row) => row.barcode) : null}
                count={filtered.length}
                disabled={filtered.length === 0}
                size="default"
              />
            </div>
          ) : null}
        </div>

        {can.filters ? (
          <details
            className="group/more border-t border-border"
            open={moreFilters ? true : undefined}
          >
            <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-sm text-muted-foreground outline-none marker:hidden hover:text-foreground focus-visible:bg-muted [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal className="size-4" />
              {t("filters.more")}
              <ChevronDown className="size-4 transition-transform group-open/more:rotate-180" />
            </summary>
            <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="inv-barcode" className="text-sm">
                  {t("filters.barcode")}
                </Label>
                <Input
                  id="inv-barcode"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  value={filters.barcode}
                  onChange={(event) => change("barcode", event.target.value)}
                />
              </div>
              <DateRange
                label={t("filters.expiry")}
                from={filters.expiryFrom}
                to={filters.expiryTo}
                onFrom={(value) => change("expiryFrom", value)}
                onTo={(value) => change("expiryTo", value)}
                id="inv-expiry"
              />
              <DateRange
                label={t("filters.entered")}
                from={filters.enteredFrom}
                to={filters.enteredTo}
                onFrom={(value) => change("enteredFrom", value)}
                onTo={(value) => change("enteredTo", value)}
                id="inv-entered"
              />
            </div>
          </details>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/40 px-4 py-2.5">
          <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="inventory-summary">
            <Badge variant="outline">{t("summary.boxes", { count: sums.boxes })}</Badge>
            <Badge variant="outline">
              {formatWeight(sums.kg)} {common("kg")}
            </Badge>
            {sums.expired > 0 ? (
              <Badge variant="destructive">{t("summary.expired", { count: sums.expired })}</Badge>
            ) : null}
            {sums.soon > 0 ? (
              <Badge variant="warning">{t("summary.soon", { count: sums.soon })}</Badge>
            ) : null}
          </p>
          {hasFilters(filters) ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ms-auto"
              onClick={() => {
                setFilters(NO_FILTERS);
                setShown(PAGE);
              }}
            >
              <FilterX data-icon="inline-start" />
              {t("filters.clear")}
            </Button>
          ) : null}
        </div>
      </Card>

      {building ? (
        <PalletBuilder
          rows={rows}
          shown={filtered}
          selected={selected}
          onSelect={setSelected}
          onAdd={addScanned}
          onRemove={toggle}
          onMake={makePallet}
          onCancel={() => {
            setSelected(new Set());
            setBuilding(false);
          }}
          making={making}
          busy={making || palletJob !== null}
          canTick={can.pallets}
          canScan={can.palletsScan}
        />
      ) : null}

      {filtered.length === 0 ? (
        <Card className="rise p-10 text-center text-muted-foreground" data-testid="inventory-empty">
          {rows.length === 0 ? t("noStock") : t("noMatch")}
        </Card>
      ) : (
        <div
          className="rise grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
          style={{ "--i": 3 } as React.CSSProperties}
        >
          <section className="space-y-2">
            <h2 className="px-1 text-sm font-semibold text-muted-foreground">
              {t("items.title", { count: groups.length })}
            </h2>
            <ul
              className="space-y-2 lg:max-h-[75vh] lg:overflow-y-auto lg:p-1"
              data-testid="inventory-items"
            >
              {groups.map((group) => (
                <li key={group.itemNumber} className="space-y-2">
                  <ItemButton
                    group={group}
                    open={group.itemNumber === openItem}
                    onClick={() => choose(group.itemNumber)}
                  />
                  {!wide && group.itemNumber === openItem ? details : null}
                </li>
              ))}
            </ul>
          </section>
          {wide ? (
            <div className="lg:sticky lg:top-[calc(var(--page-header,0px)+1rem)]">{details}</div>
          ) : null}
        </div>
      )}

      {palletJob ? <LabelPrintSheet job={palletJob} /> : null}
      <DeleteStockBoxDialog row={deleting} onClose={() => setDeleting(null)} />
      <DeleteManyBoxesDialog
        open={askMany}
        rows={rows.filter((row) => toDelete.has(row.barcode))}
        onClose={() => setAskMany(false)}
        onDone={(left) => {
          setToDelete(new Set(left));
          if (left.length === 0) setChoosing(false);
        }}
      />

      {printing ? (
        <ReportPrintSheet dir={locale === "he" ? "rtl" : "ltr"}>
          <ReportBody rows={filtered} sums={sums} today={today} filters={filters} />
        </ReportPrintSheet>
      ) : null}
    </div>
  );
}

function RoomCard({
  name,
  code,
  sums,
  active,
  onClick,
  icon,
}: {
  name: string;
  code?: string;
  sums: ReturnType<typeof totals>;
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
}) {
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      data-testid="room-card"
      className={cn(
        "flex size-full items-start justify-between gap-3 rounded-2xl border p-4 text-start transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        active
          ? "border-primary bg-primary text-primary-foreground shadow-md"
          : "border-border bg-card hover:border-gold/60 hover:bg-gold-soft/40",
      )}
    >
      <div className="min-w-0 space-y-1">
        <p dir="auto" className="text-start text-lg leading-tight font-semibold">
          {name}
        </p>
        {code ? (
          <p
            dir="ltr"
            className={cn(
              "text-start font-mono text-xs",
              active ? "text-primary-foreground/70" : "text-muted-foreground",
            )}
          >
            {code}
          </p>
        ) : null}
        <p
          className={cn(
            "flex flex-wrap gap-x-3 gap-y-0.5 pt-1 text-sm tabular-nums",
            active ? "text-primary-foreground/85" : "text-muted-foreground",
          )}
        >
          <span>{t("summary.boxes", { count: sums.boxes })}</span>
          <span>
            {formatWeight(sums.kg)} {common("kg")}
          </span>
          {sums.expired > 0 ? (
            <span className={cn("font-semibold", !active && "text-destructive")}>
              {t("summary.expired", { count: sums.expired })}
            </span>
          ) : null}
        </p>
      </div>
      <span
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-full",
          active
            ? "bg-primary-foreground/15 text-primary-foreground"
            : "border border-gold/40 bg-gold-soft text-gold",
        )}
      >
        {icon}
      </span>
    </button>
  );
}

function ItemButton({
  group,
  open,
  onClick,
}: {
  group: ItemGroup;
  open: boolean;
  onClick: () => void;
}) {
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onClick}
      data-testid="inventory-item"
      data-item={group.itemNumber}
      className={cn(
        "flex w-full items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-start transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        // The chosen item: its outline drawn inside the card, so the edge of the list never cuts it.
        open
          ? "border-primary bg-gold-soft/40 shadow-sm ring-1 ring-primary ring-inset"
          : cn(
              "hover:border-gold/60",
              group.sums.expired > 0 ? "border-destructive/30 bg-destructive/5" : "border-border",
            ),
      )}
    >
      <div className="min-w-0 space-y-1">
        <p className="flex flex-wrap items-center gap-2">
          <span dir="auto" className="font-semibold">
            {group.itemName}
          </span>
          {group.category ? (
            <Badge variant="outline" className="font-normal">
              {group.category}
            </Badge>
          ) : null}
        </p>
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span dir="ltr">{group.itemNumber}</span>
          {group.sums.expired > 0 ? (
            <Badge variant="destructive">
              <AlertTriangle />
              {t("summary.expired", { count: group.sums.expired })}
            </Badge>
          ) : null}
          {group.sums.soon > 0 ? (
            <Badge variant="warning">{t("summary.soon", { count: group.sums.soon })}</Badge>
          ) : null}
        </p>
      </div>
      <div className="shrink-0 text-end">
        <p className="font-semibold tabular-nums">
          {formatWeight(group.sums.kg)}{" "}
          <span className="text-xs font-normal text-muted-foreground">{common("kg")}</span>
        </p>
        <p className="text-xs text-muted-foreground">
          {t("summary.boxes", { count: group.sums.boxes })}
        </p>
      </div>
    </button>
  );
}

/** The chosen item: its totals and every one of its boxes. */
function ItemDetails({
  group,
  showRoom,
  shown,
  onMore,
  pick,
  onDelete,
  chooser,
}: {
  onDelete: ((row: InventoryRow) => void) | null;
  /** Choosing several boxes to delete together; null when this person may not delete. */
  chooser: {
    on: boolean;
    selected: Set<string>;
    toggle: (barcode: string) => void;
    setMany: (barcodes: string[], on: boolean) => void;
    start: () => void;
    stop: () => void;
    ask: () => void;
    chosenKg: number;
  } | null;
  group: ItemGroup;
  showRoom: boolean;
  shown: number;
  onMore: () => void;
  pick: {
    selected: Set<string>;
    toggle: (barcode: string) => void;
    label: (barcode: string) => string;
  } | null;
}) {
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  const visible = group.rows.slice(0, shown);
  const roomNames = [...new Set(group.rows.map((row) => row.warehouseName))];
  // Boxes Priority knows only by a short number cannot be deleted from here.
  const deletable = visible.filter((row) => row.barcode.length > 16).map((row) => row.barcode);
  return (
    <Card className="gap-0 overflow-hidden p-0" data-testid="item-details">
      <div className="space-y-4 border-b border-border p-4">
        <div className="flex items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full border border-gold/40 bg-gold-soft text-gold">
            <Package className="size-5" />
          </span>
          <div className="min-w-0">
            <h3 dir="auto" className="font-serif text-xl font-semibold">
              {group.itemName}
            </h3>
            <p dir="ltr" className="text-start text-xs text-muted-foreground">
              {group.itemNumber}
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat label={t("items.weight")}>
            {formatWeight(group.sums.kg)} {common("kg")}
          </Stat>
          <Stat label={t("items.boxes")}>{t("summary.boxes", { count: group.sums.boxes })}</Stat>
          <Stat label={t("items.rooms")} className="col-span-2 sm:col-span-1">
            <span dir="auto">{roomNames.join(", ")}</span>
          </Stat>
        </dl>
      </div>

      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <p className="text-sm font-semibold text-muted-foreground">
          {t("items.boxList", { count: group.rows.length })}
        </p>
        {chooser && !chooser.on ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="ms-auto text-destructive hover:text-destructive"
            onClick={chooser.start}
          >
            <ListChecks data-icon="inline-start" />
            {t("delete.choose")}
          </Button>
        ) : null}
      </div>
      {chooser?.on ? (
        <div
          className="mx-3 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2"
          data-testid="delete-many-bar"
        >
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              className="size-5 accent-destructive"
              checked={deletable.length > 0 && deletable.every((b) => chooser.selected.has(b))}
              onChange={(event) => chooser.setMany(deletable, event.target.checked)}
              disabled={deletable.length === 0}
            />
            {t("delete.chooseAll", { count: deletable.length })}
          </label>
          <span className="text-sm font-semibold tabular-nums" data-testid="delete-many-count">
            {t("delete.chosen", {
              count: chooser.selected.size,
              weight: formatWeight(chooser.chosenKg),
            })}
          </span>
          <div className="ms-auto flex gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={chooser.stop}>
              {t("delete.stopChoosing")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={chooser.ask}
              disabled={chooser.selected.size === 0}
            >
              <Trash2 data-icon="inline-start" />
              {t("delete.deleteChosen", { count: chooser.selected.size })}
            </Button>
          </div>
        </div>
      ) : null}
      <ul className="space-y-2 p-3" data-testid="inventory-boxes">
        {visible.map((row, index) => (
          <li
            key={`${row.barcode}-${index}`}
            data-testid="inventory-box"
            data-status={row.status}
            data-barcode={row.barcode}
            data-warehouse={row.warehouseName}
            className={cn(
              "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-border px-3 py-2.5",
              row.status === "expired" && "border-destructive/25 bg-destructive/5",
              row.status === "soon" && "border-warning/30 bg-warning-soft/70",
            )}
          >
            <div className="min-w-0 space-y-0.5">
              <p dir="ltr" className="text-start font-mono text-sm break-all">
                {row.barcode}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {t("columns.weight")}:{" "}
                <b dir="ltr" className="font-semibold text-foreground">
                  {formatWeight(row.weightKg)}
                </b>
                {showRoom ? (
                  <>
                    {" · "}
                    <span dir="auto">{row.warehouseName}</span>
                  </>
                ) : null}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="space-y-0.5 text-end text-xs text-muted-foreground tabular-nums">
                <p>
                  {t("columns.expiry")}:{" "}
                  <b
                    dir="ltr"
                    className={cn(
                      "font-semibold text-foreground",
                      row.status === "expired" && "text-destructive",
                      row.status === "soon" && "text-warning",
                    )}
                  >
                    {formatDate(row.expiryDate)}
                  </b>
                </p>
                <p>
                  {t("columns.entered")}: <span dir="ltr">{formatDate(row.enteredDate)}</span>
                  {row.slaughterDate ? (
                    <>
                      {" · "}
                      {t("columns.slaughter")}:{" "}
                      <span dir="ltr">{formatDate(row.slaughterDate)}</span>
                    </>
                  ) : null}
                </p>
              </div>
              <StatusNote row={row} />
              {pick ? (
                <input
                  type="checkbox"
                  className="size-5 accent-primary"
                  aria-label={pick.label(row.barcode)}
                  checked={pick.selected.has(row.barcode)}
                  onChange={() => pick.toggle(row.barcode)}
                />
              ) : null}
              {chooser?.on ? (
                <input
                  type="checkbox"
                  className="size-5 accent-destructive disabled:opacity-40"
                  aria-label={t("delete.pick", { barcode: row.barcode })}
                  title={row.barcode.length <= 16 ? t("delete.shortNumberTip") : undefined}
                  checked={chooser.selected.has(row.barcode)}
                  disabled={row.barcode.length <= 16}
                  onChange={() => chooser.toggle(row.barcode)}
                />
              ) : null}
              {onDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="ms-2 size-8 shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                  aria-label={t("delete.button", { barcode: row.barcode })}
                  title={t("delete.button", { barcode: row.barcode })}
                  onClick={() => onDelete(row)}
                >
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {group.rows.length > visible.length ? (
        <div className="border-t border-border bg-muted/40 p-3 text-center">
          <Button type="button" variant="outline" onClick={onMore}>
            {t("showMore", { shown: visible.length, total: group.rows.length })}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

function Stat({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-xl border border-border px-3 py-2", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{children}</dd>
    </div>
  );
}

function StatusNote({ row }: { row: InventoryRow }) {
  const t = useTranslations("inventory");
  if (row.status === "valid") return null;
  return (
    <Badge variant={row.status === "expired" ? "destructive" : "warning"}>
      {row.status === "expired"
        ? t("expiredAgo", { count: -row.daysLeft })
        : row.daysLeft === 0
          ? t("expiresToday")
          : t("expiresIn", { count: row.daysLeft })}
    </Badge>
  );
}

function DateRange({
  label,
  from,
  to,
  onFrom,
  onTo,
  id,
}: {
  label: string;
  from: string;
  to: string;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
  id: string;
}) {
  const t = useTranslations("inventory.filters");
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1.5 text-sm leading-none font-medium">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        <Input
          id={`${id}-from`}
          type="date"
          dir="ltr"
          aria-label={`${label}: ${t("from")}`}
          value={from}
          onChange={(event) => onFrom(event.target.value)}
        />
        <Input
          id={`${id}-to`}
          type="date"
          dir="ltr"
          aria-label={`${label}: ${t("to")}`}
          value={to}
          onChange={(event) => onTo(event.target.value)}
        />
      </div>
    </fieldset>
  );
}

/** What the PDF holds: a heading, what was filtered, the totals and every box in plain black on white. */
function ReportBody({
  rows,
  sums,
  today,
  filters,
}: {
  rows: InventoryRow[];
  sums: ReturnType<typeof totals>;
  today: string;
  filters: InventoryFilters;
}) {
  const t = useTranslations("inventory");
  const common = useTranslations("common");
  const cell = "border border-neutral-400 px-2 py-1 text-start align-top";
  return (
    <div style={{ fontSize: "10pt", fontFamily: "inherit" }}>
      <h1 style={{ fontSize: "16pt", fontWeight: 700 }}>{t("report.title")}</h1>
      <p>
        {t("report.date", { date: formatDate(today) })} ·{" "}
        {t("summary.boxes", { count: sums.boxes })} · {formatWeight(sums.kg)} {common("kg")} ·{" "}
        {t("summary.expired", { count: sums.expired })} · {t("summary.soon", { count: sums.soon })}
      </p>
      {hasFilters(filters) ? <p>{t("report.filtered")}</p> : null}

      {/* First each item with its boxes and weight, as on the screen; then every box. */}
      <h2 style={{ fontSize: "12pt", fontWeight: 700, marginTop: "6mm" }}>
        {t("report.itemsTitle")}
      </h2>
      <table
        style={{ width: "100%", borderCollapse: "collapse", marginTop: "2mm" }}
        data-testid="report-items"
      >
        <thead>
          <tr style={{ background: "#eee" }}>
            <th className={cell}>{t("columns.item")}</th>
            <th className={cell}>{t("columns.itemNumber")}</th>
            <th className={cell}>{t("columns.category")}</th>
            <th className={cell}>{t("report.boxes")}</th>
            <th className={cell}>{t("columns.weight")}</th>
          </tr>
        </thead>
        <tbody>
          {groupByItem(rows).map((group) => (
            <tr key={group.itemNumber}>
              <td className={cell}>{group.itemName}</td>
              <td className={cell} dir="ltr">
                {group.itemNumber}
              </td>
              <td className={cell}>{group.category}</td>
              <td className={cell} dir="ltr">
                {formatInteger(group.sums.boxes)}
              </td>
              <td className={cell} dir="ltr">
                {formatWeight(group.sums.kg)}
              </td>
            </tr>
          ))}
          <tr style={{ fontWeight: 700, background: "#f6f6f6" }}>
            <td className={cell} colSpan={3}>
              {t("report.total")}
            </td>
            <td className={cell} dir="ltr">
              {formatInteger(sums.boxes)}
            </td>
            <td className={cell} dir="ltr">
              {formatWeight(sums.kg)}
            </td>
          </tr>
        </tbody>
      </table>

      <h2 style={{ fontSize: "12pt", fontWeight: 700, marginTop: "6mm" }}>
        {t("report.boxesTitle")}
      </h2>
      <table
        style={{ width: "100%", borderCollapse: "collapse", marginTop: "2mm" }}
        data-testid="report-boxes"
      >
        <thead>
          <tr style={{ background: "#eee" }}>
            {(
              [
                "item",
                "warehouse",
                "barcode",
                "weight",
                "slaughter",
                "expiry",
                "daysLeft",
                "entered",
              ] as const
            ).map((column) => (
              <th key={column} className={cell}>
                {t(`columns.${column}`)}
              </th>
            ))}
            <th className={cell}>{t("columns.status")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={`${row.barcode}-${index}`}
              style={{
                background:
                  row.status === "expired"
                    ? "#fbe3e1"
                    : row.status === "soon"
                      ? "#fcf1dc"
                      : undefined,
              }}
            >
              <td className={cell}>
                {row.itemName} <span dir="ltr">({row.itemNumber})</span>
              </td>
              <td className={cell}>{row.warehouseName}</td>
              <td className={cell} dir="ltr">
                {row.barcode}
              </td>
              <td className={cell} dir="ltr">
                {formatWeight(row.weightKg)}
              </td>
              <td className={cell} dir="ltr">
                {row.slaughterDate ? formatDate(row.slaughterDate) : "—"}
              </td>
              <td className={cell} dir="ltr">
                {formatDate(row.expiryDate)}
              </td>
              <td className={cell} dir="ltr">
                {formatInteger(row.daysLeft)}
              </td>
              <td className={cell} dir="ltr">
                {formatDate(row.enteredDate)}
              </td>
              <td className={cell}>{t(`status.${row.status}`)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ marginTop: "4mm" }}>{t("report.count", { count: formatInteger(rows.length) })}</p>
    </div>
  );
}

/** Asks once before the chosen boxes are deleted from stock, then deletes them one after another. */
function DeleteManyBoxesDialog({
  open,
  rows,
  onClose,
  onDone,
}: {
  open: boolean;
  rows: InventoryRow[];
  onClose: () => void;
  /** Called with the boxes that were not deleted; they stay chosen. */
  onDone: (left: string[]) => void;
}) {
  const t = useTranslations("inventory.delete");
  const errors = useTranslations("receiving.errors");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const kg = rows.reduce((sum, row) => sum + row.weightKg, 0);

  function remove() {
    const barcodes = rows.map((row) => row.barcode);
    startTransition(async () => {
      const result = await deleteInventoryBoxesAction(barcodes);
      if (!result.ok) return void toast.error(errors(result.error));
      if (result.deleted.length > 0) {
        toast.success(t("manyDeleted", { count: result.deleted.length }));
      }
      if (result.failed.length > 0) {
        toast.error(
          t("manyFailed", {
            count: result.failed.length,
            reason: errors(result.failed[0]!.error),
          }),
        );
      }
      onDone(result.failed.map((f) => f.barcode));
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next || pending ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md" data-testid="delete-many-dialog">
        <DialogTitleBlock
          icon={<Trash2 />}
          title={t("manyTitle", { count: rows.length })}
          description={t("manyBody", { count: rows.length, weight: formatWeight(kg) })}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>
            {t("cancel")}
          </Button>
          <Button variant="destructive" onClick={remove} disabled={pending || rows.length === 0}>
            <Trash2 data-icon="inline-start" />
            {pending ? t("deleting") : t("deleteChosen", { count: rows.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Asks before a box is deleted from stock; it goes out of Priority first, then out of this system. */
function DeleteStockBoxDialog({ row, onClose }: { row: InventoryRow | null; onClose: () => void }) {
  const t = useTranslations("inventory.delete");
  const errors = useTranslations("receiving.errors");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Priority keeps only 16 characters of a box: such a number cannot name one box.
  const short = row !== null && row.barcode.length <= 16;

  function remove() {
    if (!row) return;
    startTransition(async () => {
      const result = await deleteInventoryBoxAction(row.barcode);
      if (!result.ok) return void toast.error(errors(result.error));
      toast.success(t("deleted"));
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={row !== null} onOpenChange={(next) => (next || pending ? undefined : onClose())}>
      <DialogContent className="sm:max-w-md" data-testid="delete-stock-box-dialog">
        {row ? (
          <>
            <DialogTitleBlock
              icon={<Trash2 />}
              title={t("title")}
              description={
                short
                  ? t("shortNumber")
                  : t("body", {
                      name: row.itemName,
                      barcode: row.barcode,
                      weight: formatWeight(row.weightKg),
                    })
              }
            />
            <DialogFooter>
              <Button variant="outline" onClick={onClose} disabled={pending}>
                {t("cancel")}
              </Button>
              {short ? null : (
                <Button variant="destructive" onClick={remove} disabled={pending}>
                  <Trash2 data-icon="inline-start" />
                  {pending ? t("deleting") : t("confirm")}
                </Button>
              )}
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
