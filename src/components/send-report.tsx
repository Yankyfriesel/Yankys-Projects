"use client";

import { Download, FileSpreadsheet, FileText, Mail, MessageCircle, Send } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  emailReportAction,
  reportFileAction,
  type ShareErrorCode,
} from "@/app/(app)/share-report-actions";
import { DialogTitleBlock } from "@/components/dialog-parts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, todayIso } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { whatsappNumber } from "@/lib/whatsapp";
import type { ReportKind } from "@/server/share-report";

const EMAIL_KEY = "northfield.share.email";
const PHONE_KEY = "northfield.share.phone";

function remembered(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not kept in a private window; nothing else changes.
  }
}

type Format = "pdf" | "excel";
type Prepared = { state: "loading" } | { state: "ready"; file: File } | { state: "failed" };
const FORMAT_KEY = "northfield.share.format";

/**
 * "Send" next to a report's export buttons: opens a window to email the report (Excel and PDF)
 * to any address, or to send it on WhatsApp as a PDF or an Excel file. On a phone WhatsApp is
 * reached through the phone's share window, file and all. On a computer WhatsApp cannot be
 * handed a file by a website, so the file is downloaded, a chat is opened, and the window says
 * to drag the file into it.
 */
export function SendReportButton({
  kind,
  barcodes,
  count,
  disabled,
  size = "sm",
}: {
  kind: ReportKind;
  /** The boxes on the screen after its filters; null for the whole report. */
  barcodes: string[] | null;
  count: number;
  disabled?: boolean;
  size?: "sm" | "default";
}) {
  const t = useTranslations("share");
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<ShareErrorCode | null>(null);
  const [sending, startSending] = useTransition();
  const [format, setFormat] = useState<Format>("pdf");
  const [prepared, setPrepared] = useState<Prepared>({ state: "loading" });
  /** The file just downloaded on a computer, to drag into the WhatsApp chat. */
  const [downloaded, setDownloaded] = useState<string | null>(null);

  // The file is made as soon as the window opens (and again when the other kind is chosen), so
  // that sharing it is one press: the phone's share window only opens straight after a press.
  // The boxes as text, so that the same boxes in a new list do not make the file again.
  const boxes = barcodes ? barcodes.join("\n") : null;
  useEffect(() => {
    if (!open) return;
    let current = true;
    void reportFileAction({
      kind,
      barcodes: boxes === null ? null : boxes.split("\n"),
      format,
    }).then(
      (result) => {
        if (!current) return;
        if (!result.ok) {
          setError(result.error);
          return setPrepared({ state: "failed" });
        }
        const bytes = Uint8Array.from(atob(result.base64), (c) => c.charCodeAt(0));
        setPrepared({
          state: "ready",
          file: new File([bytes], result.filename, { type: result.contentType }),
        });
      },
      () => current && setPrepared({ state: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [open, kind, boxes, format]);

  function show(next: boolean) {
    if (next) {
      setEmail(remembered(EMAIL_KEY));
      setPhone(remembered(PHONE_KEY));
      setFormat(remembered(FORMAT_KEY) === "excel" ? "excel" : "pdf");
      setError(null);
      setDownloaded(null);
      setPrepared({ state: "loading" });
    }
    setOpen(next);
  }

  function chooseFormat(next: Format) {
    if (next === format) return;
    remember(FORMAT_KEY, next);
    setDownloaded(null);
    setPrepared({ state: "loading" });
    setFormat(next);
  }

  function sendEmail(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    startSending(async () => {
      const result = await emailReportAction({ kind, barcodes, to: email });
      if (!result.ok) return setError(result.error);
      remember(EMAIL_KEY, result.to.join(", "));
      toast.success(t("email.sent", { to: result.to.join(", ") }));
      setOpen(false);
    });
  }

  async function shareWhatsapp() {
    if (prepared.state !== "ready") return;
    const number = whatsappNumber(phone);
    if (number === null) return void toast.error(t("whatsapp.badNumber"));
    if (number) remember(PHONE_KEY, phone.trim());
    const text = `${t(`mail.${kind}`)} ${formatDate(todayIso())}`;
    const file = prepared.file;
    const files = [file];
    const phoneLike = window.matchMedia("(pointer: coarse)").matches;
    if (phoneLike && navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files, title: text, text });
        setOpen(false);
      } catch (shareError) {
        // Closing the share window is not a failure.
        if ((shareError as Error).name !== "AbortError") toast.error(t("errors.GENERIC"));
      }
      return;
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    window.open(
      `https://wa.me/${number}?text=${encodeURIComponent(text)}`,
      "_blank",
      "noopener,noreferrer",
    );
    // The window stays open with what to do next: WhatsApp got only the words.
    setDownloaded(file.name);
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size={size}
        disabled={disabled}
        onClick={() => show(true)}
        data-testid={`share-${kind}`}
      >
        <Send data-icon="inline-start" />
        {t("button")}
      </Button>
      <Dialog open={open} onOpenChange={show}>
        {open ? (
          <DialogContent className="sm:max-w-lg" data-testid="share-dialog">
            <DialogTitleBlock icon={<Send />} title={t("title")} description={t("description")} />
            <p className="text-sm text-muted-foreground">
              {barcodes ? t("filtered", { count }) : t("all", { count })}
            </p>
            {error ? (
              <Alert variant="destructive" role="alert">
                <AlertDescription>{t(`errors.${error}`)}</AlertDescription>
              </Alert>
            ) : null}

            <form onSubmit={sendEmail} className="space-y-2 rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 font-semibold">
                <Mail className="size-4 text-gold" aria-hidden />
                {t("email.title")}
              </h3>
              <Label htmlFor="share-email" className="text-sm">
                {t("email.label")}
              </Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="share-email"
                  type="text"
                  inputMode="email"
                  dir="ltr"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  maxLength={3000}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-10 min-w-0 flex-1"
                />
                <Button type="submit" disabled={sending || email.trim() === ""}>
                  <Mail data-icon="inline-start" />
                  {sending ? t("email.sending") : t("email.send")}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">{t("email.hint")}</p>
            </form>

            <div className="space-y-2 rounded-xl border border-border p-4">
              <h3 className="flex items-center gap-2 font-semibold">
                <MessageCircle className="size-4 text-success" aria-hidden />
                {t("whatsapp.title")}
              </h3>
              <div
                role="radiogroup"
                aria-label={t("whatsapp.format")}
                className="flex items-center gap-2 text-sm"
              >
                <span className="text-muted-foreground">{t("whatsapp.format")}</span>
                {(["pdf", "excel"] as const).map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={format === option}
                    onClick={() => chooseFormat(option)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      format === option
                        ? "border-gold bg-gold-soft"
                        : "border-border bg-card hover:border-gold/60",
                    )}
                  >
                    {option === "pdf" ? (
                      <FileText className="size-4" aria-hidden />
                    ) : (
                      <FileSpreadsheet className="size-4 text-success" aria-hidden />
                    )}
                    {t(`whatsapp.formats.${option}`)}
                  </button>
                ))}
              </div>
              <Label htmlFor="share-phone" className="text-sm">
                {t("whatsapp.label")}
              </Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="share-phone"
                  type="tel"
                  dir="ltr"
                  autoComplete="tel"
                  placeholder="050-0000000"
                  value={phone}
                  maxLength={30}
                  onChange={(event) => setPhone(event.target.value)}
                  className="h-10 min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  className="text-success"
                  disabled={prepared.state !== "ready"}
                  onClick={() => void shareWhatsapp()}
                  data-testid="share-whatsapp"
                >
                  <MessageCircle data-icon="inline-start" />
                  {prepared.state === "loading" ? t("whatsapp.preparing") : t("whatsapp.share")}
                </Button>
              </div>
              {downloaded ? (
                <Alert data-testid="share-drag">
                  <Download aria-hidden />
                  <AlertDescription>
                    <span className="block font-semibold text-foreground">
                      {t("whatsapp.downloadedTitle", { file: downloaded })}
                    </span>
                    {t("whatsapp.downloaded")}
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-xs text-muted-foreground">{t("whatsapp.hint")}</p>
              )}
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}
