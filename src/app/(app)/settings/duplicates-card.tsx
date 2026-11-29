"use client";

import { CopyX, FileSpreadsheet, SearchCheck, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { DialogTitleBlock } from "@/components/dialog-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import {
  checkDuplicatesAction,
  duplicatesExcelAction,
  removeDuplicatesAction,
  sendMissingAction,
  type DuplicatesError,
} from "./duplicates-actions";
import { FoldCard } from "./fold-card";

export interface DuplicateRow {
  docno: string;
  barcode: string;
  itemNumber: string;
  itemName: string;
  weightKg: number;
  copies: number;
  removed: boolean;
}

/**
 * The boxes that went into Priority more than once, while it was sent to without reading: an
 * Excel list to look at now, a check that reads Priority (once reading works), and, for the
 * owner, deleting the extra copies the check found, after a confirmation. One copy always stays.
 */
export function DuplicatesCard({
  isOwner,
  paused,
  toCheck,
  checkedAt,
  documents,
  found,
  missing,
  twiceInStock,
  stockBoxes,
  wrongWeight,
}: {
  isOwner: boolean;
  paused: boolean;
  toCheck: number;
  checkedAt: string | null;
  documents: number;
  found: DuplicateRow[];
  /** Boxes sent from here that no receipt line in Priority has. */
  missing: { barcode: string; itemNumber: string; itemName: string; docno: string }[];
  /** Boxes Priority's stock lists on more than one line. */
  twiceInStock: { lot: string; itemNumber: string; lines: number }[];
  /** Boxes in Priority's stock, at the last check (null before one). */
  stockBoxes: number | null;
  /** Boxes whose weight in Priority's stock is several times their own. */
  wrongWeight: {
    barcode: string;
    itemNumber: string;
    itemName: string;
    weightKg: number;
    stockKg: number;
    lines: number;
  }[];
}) {
  const t = useTranslations("settings.priority.duplicates");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const left = found.filter((row) => !row.removed);
  const extraLines = left.reduce((sum, row) => sum + row.copies - 1, 0);

  const failed = (error: DuplicatesError) => void toast.error(t(`errors.${error}`));

  function download() {
    startTransition(async () => {
      const result = await duplicatesExcelAction();
      if (!result.ok) return failed(result.error);
      const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(
        new Blob([bytes], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = result.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
  }

  function check() {
    startTransition(async () => {
      const result = await checkDuplicatesAction();
      if (!result.ok) return failed(result.error);
      toast.success(t("checked", { found: result.found, documents: result.documents }));
      router.refresh();
    });
  }

  function sendMissing() {
    startTransition(async () => {
      const result = await sendMissingAction();
      if (!result.ok) return failed(result.error);
      toast.success(t("missingQueued", { count: result.count }));
      router.refresh();
    });
  }

  function remove() {
    startTransition(async () => {
      const result = await removeDuplicatesAction();
      setConfirming(false);
      if (!result.ok) return failed(result.error);
      toast.success(t("removedDone", { lines: result.removed, boxes: result.boxes }));
      router.refresh();
    });
  }

  return (
    <FoldCard
      icon={<CopyX />}
      title={t("title")}
      description={t("description")}
      index={2}
      testId="priority-duplicates"
    >
      <div className="space-y-4 p-5">
        <div className="space-y-2">
          <p className="text-sm">{t("listHint", { count: toCheck })}</p>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={download}
            data-testid="duplicates-excel"
          >
            <FileSpreadsheet data-icon="inline-start" />
            {t("excelButton")}
          </Button>
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <p className="text-sm">{t("checkHint")}</p>
          {paused ? <p className="text-sm text-warning">{t("readingPaused")}</p> : null}
          <Button
            type="button"
            variant="outline"
            disabled={pending || paused}
            onClick={check}
            data-testid="duplicates-check"
          >
            <SearchCheck data-icon="inline-start" />
            {t("check")}
          </Button>
          {checkedAt ? (
            <div className="space-y-1 text-sm" data-testid="duplicates-result">
              <p className="font-medium">
                {t("lastCheck", { at: checkedAt, documents, found: found.length })}
              </p>
              {stockBoxes !== null ? (
                <p>{t("stockCount", { boxes: stockBoxes, here: toCheck })}</p>
              ) : null}
              <p>{t("wrongWeightCount", { count: wrongWeight.length })}</p>
              <p>{t("missingCount", { count: missing.length })}</p>
              <p>{t("twiceInStockCount", { count: twiceInStock.length })}</p>
            </div>
          ) : null}
        </div>

        {wrongWeight.length > 0 ? (
          <div
            className="space-y-2 rounded-lg border border-border p-3"
            data-testid="duplicates-wrong-weight"
          >
            <p className="text-sm font-medium">{t("wrongWeightTitle")}</p>
            <ul className="max-h-64 space-y-0.5 overflow-y-auto text-xs">
              {wrongWeight.map((box) => (
                <li key={box.barcode} className="flex flex-wrap gap-x-3">
                  <span dir="ltr" className="font-mono">
                    {box.barcode}
                  </span>
                  <span>{box.itemName || box.itemNumber}</span>
                  <span>
                    {t("wrongWeightLine", {
                      real: box.weightKg.toFixed(2),
                      priority: box.stockKg.toFixed(2),
                      lines: box.lines,
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {missing.length > 0 ? (
          <div
            className="space-y-2 rounded-lg border border-border p-3"
            data-testid="duplicates-missing"
          >
            <p className="text-sm font-medium">{t("missingTitle")}</p>
            <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
              {missing.map((box) => (
                <li key={box.barcode} className="flex flex-wrap gap-x-3">
                  <span dir="ltr" className="font-mono">
                    {box.barcode}
                  </span>
                  <span>{box.itemName || box.itemNumber}</span>
                  <span dir="ltr">{box.docno}</span>
                </li>
              ))}
            </ul>
            <Button
              type="button"
              variant="outline"
              disabled={pending || paused}
              onClick={sendMissing}
              data-testid="duplicates-send-missing"
            >
              {t("sendMissing", { count: missing.length })}
            </Button>
          </div>
        ) : null}

        {twiceInStock.length > 0 ? (
          <div
            className="space-y-2 rounded-lg border border-border p-3"
            data-testid="duplicates-twice-in-stock"
          >
            <p className="text-sm font-medium">{t("twiceInStockTitle")}</p>
            <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
              {twiceInStock.map((lot) => (
                <li key={lot.lot} className="flex flex-wrap gap-x-3">
                  <span dir="ltr" className="font-mono">
                    {lot.lot}
                  </span>
                  <span dir="ltr">{lot.itemNumber}</span>
                  <span>{t("copies", { count: lot.lines })}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {found.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm" data-testid="duplicates-table">
              <thead className="bg-muted/50 text-start">
                <tr>
                  <th className="px-3 py-2 text-start">{t("columns.item")}</th>
                  <th className="px-3 py-2 text-start">{t("columns.barcode")}</th>
                  <th className="px-3 py-2 text-start">{t("columns.document")}</th>
                  <th className="px-3 py-2 text-start">{t("columns.copies")}</th>
                </tr>
              </thead>
              <tbody>
                {found.map((row) => (
                  <tr key={`${row.docno}|${row.barcode}`} className="border-t border-border">
                    <td className="px-3 py-2">
                      <span dir="ltr">{row.itemNumber}</span>
                      <div className="text-xs text-muted-foreground">{row.itemName}</div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs" dir="ltr">
                      {row.barcode}
                    </td>
                    <td className="px-3 py-2" dir="ltr">
                      {row.docno}
                    </td>
                    <td className="px-3 py-2">
                      {row.removed ? t("fixed") : t("copies", { count: row.copies })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {isOwner && extraLines > 0 ? (
          <Button
            type="button"
            variant="destructive"
            disabled={pending || paused}
            onClick={() => setConfirming(true)}
            data-testid="duplicates-remove"
          >
            <Trash2 data-icon="inline-start" />
            {t("remove", { lines: extraLines })}
          </Button>
        ) : null}
      </div>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        {confirming ? (
          <DialogContent data-testid="duplicates-confirm">
            <DialogTitleBlock
              icon={<Trash2 />}
              title={t("confirmTitle")}
              description={t("confirmText", { lines: extraLines, boxes: left.length })}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
                {t("cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={pending}
                onClick={remove}
                data-testid="duplicates-remove-confirm"
              >
                <Trash2 data-icon="inline-start" />
                {t("confirm", { lines: extraLines })}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
    </FoldCard>
  );
}
