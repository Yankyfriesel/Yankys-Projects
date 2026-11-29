"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * A settings card made like the item label printing and shipping labels cards: an icon, the
 * title and a line about it, and the settings themselves folded away until "Open the settings"
 * is pressed. What is inside stays on the page while closed, so nothing typed is lost.
 */
export function FoldCard({
  icon,
  title,
  description,
  index,
  testId,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: React.ReactNode;
  index: number;
  testId?: string;
  children: React.ReactNode;
}) {
  const t = useTranslations("settings.fold");
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <Card
      role="region"
      aria-label={title}
      className="rise gap-0 overflow-hidden p-0"
      style={{ "--i": index } as React.CSSProperties}
      data-testid={testId}
    >
      <div className="space-y-4 px-5 py-4">
        <div className="flex items-start gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-full border border-gold/40 bg-gold-soft text-gold [&_svg]:size-5">
            {icon}
          </span>
          <div className="min-w-0 space-y-1">
            <h2 className="font-serif text-2xl font-semibold">{title}</h2>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        <Button
          type="button"
          variant={open ? "outline" : "default"}
          aria-expanded={open}
          aria-controls={panel}
          data-testid={testId ? `${testId}-toggle` : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? t("close") : t("open")}
          <ChevronDown
            data-icon="inline-end"
            className={open ? "rotate-180 transition-transform" : "transition-transform"}
          />
        </Button>
      </div>
      <div id={panel} hidden={!open} className="border-t border-border">
        {children}
      </div>
    </Card>
  );
}
