"use client";

import { Mail, Save, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FoldCard } from "./fold-card";
import { saveReportRecipientsAction, sendReportNowAction } from "./report-actions";

/**
 * Who gets the inventory report by email every night at midnight, with an Excel file and a PDF
 * of every box in stock. The addresses are typed one per line (or with commas); a button sends
 * the report now, to see that it arrives.
 */
export function ReportCard({
  recipients,
  mailReady,
  canEdit,
  index,
}: {
  recipients: string[];
  /** Whether the system has an email account to send from. */
  mailReady: boolean;
  canEdit: boolean;
  index: number;
}) {
  const t = useTranslations("settings.dailyReport");
  const [pending, startTransition] = useTransition();
  const [text, setText] = useState(recipients.join("\n"));
  const [saved, setSaved] = useState(recipients.join("\n"));

  function save() {
    startTransition(async () => {
      const result = await saveReportRecipientsAction(text);
      if (!result.ok) return void toast.error(t(`errors.${result.error}`));
      const clean = result.recipients.join("\n");
      setText(clean);
      setSaved(clean);
      toast.success(result.recipients.length ? t("saved") : t("stopped"));
    });
  }

  function sendNow() {
    startTransition(async () => {
      const result = await sendReportNowAction();
      if (!result.ok) return void toast.error(t(`errors.${result.error}`));
      toast.success(t("sent", { count: result.to.length, boxes: result.boxes }));
    });
  }

  const changed = text.trim() !== saved.trim();

  return (
    <FoldCard
      icon={<Mail />}
      title={t("title")}
      description={t("description")}
      index={index}
      testId="daily-report"
    >
      <div className="space-y-3 p-4">
        {mailReady ? null : (
          <Alert variant="destructive">
            <AlertDescription>{t("noMail")}</AlertDescription>
          </Alert>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="daily-report-to" className="text-sm">
            {t("to")}
          </Label>
          <textarea
            id="daily-report-to"
            dir="ltr"
            rows={3}
            value={text}
            disabled={!canEdit || pending}
            placeholder="name@example.com"
            onChange={(event) => setText(event.target.value)}
            className="w-full rounded-lg border border-input bg-card px-3 py-2 font-mono text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
          />
          <p className="text-xs text-muted-foreground">{t("hint")}</p>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={sendNow}
              disabled={pending || changed || saved.trim() === "" || !mailReady}
            >
              <Send data-icon="inline-start" />
              {t("sendNow")}
            </Button>
            <Button type="button" onClick={save} disabled={pending || !changed}>
              <Save data-icon="inline-start" />
              {t("save")}
            </Button>
          </div>
        ) : null}
      </div>
    </FoldCard>
  );
}
