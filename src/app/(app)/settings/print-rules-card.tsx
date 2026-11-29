"use client";

import { ChevronDown, Plus, Save, Tags, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MAX_ORDER_DIGITS,
  MAX_ORIGINS,
  MIN_ORDER_DIGITS,
  type PrintRules,
} from "@/lib/labels/item-label";
import { savePrintRulesAction } from "./print-rules-actions";

/**
 * What an item label print asks for: the order number's fixed start and how many digits come
 * after it, and the countries of origin to choose from. Saved with one button.
 */
export function PrintRulesCard({
  rules,
  canEdit,
  index,
}: {
  rules: PrintRules;
  canEdit: boolean;
  index: number;
}) {
  const t = useTranslations("settings.printRules");
  const [pending, startTransition] = useTransition();
  const [prefix, setPrefix] = useState(rules.orderPrefix);
  const [digits, setDigits] = useState(String(rules.orderDigits));
  const [origins, setOrigins] = useState(rules.origins);
  const [newOrigin, setNewOrigin] = useState("");
  const [open, setOpen] = useState(false);

  const sample = `${prefix.trim().toUpperCase()}${"0".repeat(Math.max(0, Math.min(Number(digits) || 0, MAX_ORDER_DIGITS)))}`;

  function addOrigin() {
    const name = newOrigin.trim();
    if (!name) return;
    if (origins.includes(name)) return void toast.error(t("originExists"));
    if (origins.length >= MAX_ORIGINS) return void toast.error(t("errors.INVALID_ORIGINS"));
    setOrigins((current) => [...current, name]);
    setNewOrigin("");
  }

  function save() {
    startTransition(async () => {
      const result = await savePrintRulesAction({
        orderPrefix: prefix,
        orderDigits: Number(digits),
        origins,
      });
      if (!result.ok) return void toast.error(t(`errors.${result.error}`));
      setPrefix(prefix.trim().toUpperCase());
      toast.success(t("saved"));
    });
  }

  const disabled = !canEdit || pending;

  return (
    <Card
      role="region"
      aria-label={t("title")}
      className="rise gap-0 overflow-hidden p-0"
      style={{ "--i": index } as React.CSSProperties}
      data-testid="print-rules"
    >
      {/* Made like the shipping labels card: closed until "Open the settings" is pressed. */}
      <div className="space-y-4 px-5 py-4">
        <div className="flex items-start gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-full border border-gold/40 bg-gold-soft text-gold [&_svg]:size-5">
            <Tags />
          </span>
          <div className="min-w-0 space-y-1">
            <h2 className="font-serif text-2xl font-semibold">{t("title")}</h2>
            <p className="text-sm text-muted-foreground">{t("description")}</p>
          </div>
        </div>
        <Button
          type="button"
          variant={open ? "outline" : "default"}
          aria-expanded={open}
          aria-controls="print-rules-settings"
          data-testid="print-rules-toggle"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? t("close") : t("open")}
          <ChevronDown
            data-icon="inline-end"
            className={open ? "rotate-180 transition-transform" : "transition-transform"}
          />
        </Button>
      </div>
      {open ? (
        <div id="print-rules-settings" className="border-t border-border">
          <div className="grid gap-5 p-4 md:grid-cols-2">
            <section className="space-y-3">
              <h3 className="text-sm font-semibold">{t("orderTitle")}</h3>
              <div className="flex flex-wrap items-end gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="print-rules-prefix" className="text-xs">
                    {t("prefix")}
                  </Label>
                  <Input
                    id="print-rules-prefix"
                    dir="ltr"
                    autoComplete="off"
                    maxLength={20}
                    className="h-10 w-40 font-mono uppercase"
                    value={prefix}
                    disabled={disabled}
                    onChange={(event) => setPrefix(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="print-rules-digits" className="text-xs">
                    {t("digits")}
                  </Label>
                  <Input
                    id="print-rules-digits"
                    type="number"
                    inputMode="numeric"
                    dir="ltr"
                    min={MIN_ORDER_DIGITS}
                    max={MAX_ORDER_DIGITS}
                    className="h-10 w-24"
                    value={digits}
                    disabled={disabled}
                    onChange={(event) => setDigits(event.target.value)}
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("example")}{" "}
                <span dir="ltr" className="font-mono font-semibold text-foreground">
                  {sample}
                </span>
              </p>
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold">{t("originsTitle")}</h3>
              <ul className="space-y-1.5" data-testid="print-rules-origins">
                {origins.map((origin) => (
                  <li
                    key={origin}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5"
                  >
                    <span dir="auto">{origin}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      aria-label={t("removeOrigin", { origin })}
                      disabled={disabled || origins.length <= 1}
                      onClick={() => setOrigins((current) => current.filter((o) => o !== origin))}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  addOrigin();
                }}
              >
                <Input
                  aria-label={t("newOrigin")}
                  placeholder={t("newOrigin")}
                  dir="auto"
                  maxLength={40}
                  className="h-10"
                  value={newOrigin}
                  disabled={disabled}
                  onChange={(event) => setNewOrigin(event.target.value)}
                />
                <Button type="submit" variant="outline" disabled={disabled || !newOrigin.trim()}>
                  <Plus data-icon="inline-start" />
                  {t("addOrigin")}
                </Button>
              </form>
            </section>
          </div>

          {canEdit ? (
            <div className="flex justify-end border-t border-border bg-muted/40 px-4 py-3">
              <Button type="button" onClick={save} disabled={pending}>
                <Save data-icon="inline-start" />
                {pending ? t("saving") : t("save")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
