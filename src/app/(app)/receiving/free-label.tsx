"use client";

import { Eraser, PenLine, Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { DialogTitleBlock } from "@/components/dialog-parts";
import { ElementView } from "@/components/labels/element-view";
import { LabelPrintSheet, printLabelSheet, type PrintJob } from "@/components/labels/label-print";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { FONTS, type LabelElement, type LabelValues } from "@/lib/labels/model";

/** The free label: 100 x 100 mm, as the box labels' printer takes. */
const SIZE_MM = 100;
/** The margin around the text, in millimetres. */
const MARGIN_MM = 5;
const SIZES = [12, 16, 20, 24, 28, 32, 40, 48, 60, 72, 90, 110] as const;
/** On screen the label is drawn this many pixels to the millimetre. */
const PREVIEW_PX = 3;
const NO_VALUES = {} as LabelValues;
/** The most labels one press prints. */
const MAX_COPIES = 100;

const FONT_KEY = "receiving.freeLabel.font";
const SIZE_KEY = "receiving.freeLabel.size";

function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept; the next label starts with the usual font and size.
  }
}

/** The label's one element: the text typed, centred in the label, in the font and size chosen. */
function textElement(text: string, font: (typeof FONTS)[number], size: number): LabelElement {
  return {
    id: "free-text",
    type: "text",
    x: MARGIN_MM,
    y: MARGIN_MM,
    w: SIZE_MM - MARGIN_MM * 2,
    h: SIZE_MM - MARGIN_MM * 2,
    text,
    style: { fontSize: size, bold: true, font, align: "center", dir: "auto" },
  };
}

/**
 * A label with any text, 100 x 100 mm, printed like the box labels. The window opens ready to
 * type; only the font and the size can be chosen, and both are remembered on this computer.
 */
export function FreeLabelButton() {
  const t = useTranslations("receiving.freeLabel");
  const fonts = useTranslations("labels.editor.fonts");
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [font, setFont] = useState<(typeof FONTS)[number]>("sans");
  const [size, setSize] = useState(40);
  /** How many labels; empty prints one. */
  const [copies, setCopies] = useState("");
  const [job, setJob] = useState<PrintJob | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const count = copies.trim() === "" ? 1 : Number(copies);
  const copiesOk = Number.isInteger(count) && count >= 1 && count <= MAX_COPIES;

  /** Back to an empty label: the text and the copies (the font and size stay as chosen). */
  function clearAll() {
    setText("");
    setCopies("");
    textRef.current?.focus();
  }

  function show(next: boolean) {
    if (next) {
      const savedFont = remembered(FONT_KEY);
      if (savedFont && (FONTS as readonly string[]).includes(savedFont))
        setFont(savedFont as (typeof FONTS)[number]);
      const savedSize = Number(remembered(SIZE_KEY));
      if ((SIZES as readonly number[]).includes(savedSize)) setSize(savedSize);
    }
    setOpen(next);
  }

  // Once the label is on the page, the print window opens; the text stays for another copy.
  useEffect(() => {
    if (!job) return;
    printLabelSheet(job.widthMm, job.heightMm, () => setJob(null));
  }, [job]);

  function print() {
    if (!text.trim() || !copiesOk) return;
    setJob({
      widthMm: SIZE_MM,
      heightMm: SIZE_MM,
      elements: [textElement(text, font, size)],
      values: NO_VALUES,
      copies: count,
    });
  }

  const element = textElement(text, font, size);
  const select =
    "h-10 w-full rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

  return (
    <>
      <Button type="button" variant="outline" onClick={() => show(true)} data-testid="free-label">
        <PenLine data-icon="inline-start" />
        {t("button")}
      </Button>
      <Dialog open={open} onOpenChange={show}>
        {open ? (
          <DialogContent className="sm:max-w-2xl" data-testid="free-label-dialog">
            <DialogTitleBlock
              icon={<PenLine />}
              title={t("title")}
              description={t("description")}
            />
            <div className="grid gap-5 sm:grid-cols-[1fr_auto]">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="free-label-text">{t("text")}</Label>
                  <textarea
                    id="free-label-text"
                    ref={textRef}
                    autoFocus
                    dir="auto"
                    rows={5}
                    maxLength={500}
                    value={text}
                    onChange={(event) => setText(event.target.value)}
                    onKeyDown={(event) => {
                      // Ctrl+Enter prints; Enter alone starts a new line.
                      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) print();
                    }}
                    className="block w-full resize-y rounded-lg border border-input bg-card px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                  />
                </div>
                <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_5rem] gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="free-label-font">{t("font")}</Label>
                    <select
                      id="free-label-font"
                      value={font}
                      onChange={(event) => {
                        const next = event.target.value as (typeof FONTS)[number];
                        setFont(next);
                        remember(FONT_KEY, next);
                      }}
                      className={select}
                    >
                      {FONTS.map((key) => (
                        <option key={key} value={key}>
                          {fonts(key)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="free-label-size">{t("size")}</Label>
                    <select
                      id="free-label-size"
                      value={size}
                      onChange={(event) => {
                        const next = Number(event.target.value);
                        setSize(next);
                        remember(SIZE_KEY, String(next));
                      }}
                      className={select}
                    >
                      {SIZES.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="free-label-copies">{t("copies")}</Label>
                    <input
                      id="free-label-copies"
                      type="number"
                      inputMode="numeric"
                      dir="ltr"
                      min={1}
                      max={MAX_COPIES}
                      placeholder="1"
                      value={copies}
                      onChange={(event) => setCopies(event.target.value)}
                      aria-invalid={!copiesOk}
                      className={`${select} text-center aria-invalid:border-destructive`}
                    />
                  </div>
                </div>
                {!copiesOk ? (
                  <p className="text-xs text-destructive">{t("copiesHint", { max: MAX_COPIES })}</p>
                ) : null}
              </div>
              {/* The label as it prints, 100 x 100 mm drawn small. */}
              <div
                className="relative mx-auto overflow-hidden rounded-md border border-border bg-white shadow-sm"
                style={{ width: SIZE_MM * PREVIEW_PX, height: SIZE_MM * PREVIEW_PX }}
                data-testid="free-label-preview"
                aria-hidden
              >
                <ElementView element={element} scale={PREVIEW_PX} values={NO_VALUES} />
              </div>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                size="lg"
                disabled={!text && !copies}
                onClick={clearAll}
                data-testid="free-label-clear"
              >
                <Eraser data-icon="inline-start" />
                {t("clear")}
              </Button>
              <Button type="button" variant="outline" size="lg" onClick={() => show(false)}>
                {t("close")}
              </Button>
              <Button
                type="button"
                size="lg"
                disabled={!text.trim() || !copiesOk || job !== null}
                onClick={print}
              >
                <Printer data-icon="inline-start" />
                {t("print")}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>
      {job ? <LabelPrintSheet job={job} /> : null}
    </>
  );
}
