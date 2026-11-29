"use client";

import {
  Cable,
  CircleCheck,
  CircleX,
  PauseCircle,
  PlayCircle,
  PlugZap,
  Settings2,
  Unplug,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { DialogTitleBlock } from "@/components/dialog-parts";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  savePriorityConnectionAction,
  sendWaitingNowAction,
  setPriorityPausedAction,
  setSendingPausedAction,
  testPriorityConnectionAction,
  type ConnectionTest,
  type SettingsErrorCode,
} from "./actions";
import { FoldCard } from "./fold-card";

export interface PriorityCardProps {
  /** Whether this system reads the real Priority (PRIORITY_MODE=live) or the stand-in with sample data. */
  live: boolean;
  baseUrl: string;
  /** Whether an access key is saved; the key itself never reaches the browser. */
  hasKey: boolean;
  hasPassword: boolean;
  canEdit: boolean;
  /** Whether Priority is paused (nothing asked of it or sent to it). */
  paused: boolean;
  /** Boxes received here that Priority does not have yet. */
  waiting: number;
  /** Whether sending boxes is paused (apart from reading). */
  sendPaused: boolean;
  /** Waiting boxes that may be in Priority already, sent once reading is back. */
  needsCheck: number;
  /** Priority's answer to the last box it turned down. */
  lastRefusal: { at: string; barcode: string; code: string; words: string } | null;
}

/** How to reach Priority. Until phase 6 the stand-in answers; the details are stored for then. */
export function PriorityCard(props: PriorityCardProps) {
  const t = useTranslations("settings.priority");
  const [open, setOpen] = useState(false);
  const [testing, startTest] = useTransition();
  const [result, setResult] = useState<ConnectionTest | null>(null);

  const notSet = t("notSet");

  return (
    <FoldCard
      icon={<Cable />}
      title={t("title")}
      description={t("description")}
      index={2}
      testId="priority-connection"
    >
      <div className="space-y-5 p-5">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <Row label={t("mode")}>
            <Badge variant={props.live ? "success" : "info"} data-testid="priority-mode">
              <PlugZap />
              {props.live ? t("modeLive") : t("modeFake")}
            </Badge>
          </Row>
          <Row label={t("address")}>
            {props.baseUrl ? (
              <span dir="ltr" className="break-all">
                {props.baseUrl}
              </span>
            ) : (
              <span className="text-muted-foreground">{notSet}</span>
            )}
          </Row>
          <Row label={t("key")}>
            {props.hasKey ? (
              <Badge variant="success">
                <CircleCheck />
                {t("keySaved")}
              </Badge>
            ) : (
              <span className="text-muted-foreground">{notSet}</span>
            )}
          </Row>
          <Row label={t("password")}>
            {props.hasPassword ? (
              <Badge variant="success">
                <CircleCheck />
                {t("passwordSaved")}
              </Badge>
            ) : (
              <span className="text-muted-foreground">{notSet}</span>
            )}
          </Row>
        </dl>

        <p className="text-sm text-muted-foreground">
          {props.live ? t("liveNoteLive") : t("liveNote")}
        </p>

        {result ? (
          <Alert variant={result.ok ? "default" : "destructive"}>
            {result.ok ? <CircleCheck /> : <CircleX />}
            <AlertDescription>
              {result.ok
                ? t(result.mode === "live" ? "testOkLive" : "testOk", {
                    count: result.warehouses,
                    ms: result.ms,
                  })
                : t(`errors.${result.error}`)}
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={testing}
            onClick={() => startTest(async () => setResult(await testPriorityConnectionAction()))}
          >
            <Unplug data-icon="inline-start" />
            {testing ? t("testing") : t("test")}
          </Button>
          {props.canEdit ? (
            <Button onClick={() => setOpen(true)}>
              <Settings2 data-icon="inline-start" />
              {t("edit")}
            </Button>
          ) : null}
        </div>
      </div>

      <PauseBox
        paused={props.paused}
        sendPaused={props.sendPaused}
        waiting={props.waiting}
        needsCheck={props.needsCheck}
        lastRefusal={props.lastRefusal}
        canEdit={props.canEdit}
      />

      <Dialog open={open} onOpenChange={setOpen}>
        {open ? <ConnectionForm {...props} onClose={() => setOpen(false)} /> : null}
      </Dialog>
    </FoldCard>
  );
}

/**
 * Pausing Priority: nothing is asked of it or sent to it while the work goes on, and resuming
 * sends every waiting box. Shown open, under the connection, so it is found at once.
 */
function PauseBox({
  paused,
  sendPaused,
  waiting,
  needsCheck,
  lastRefusal,
  canEdit,
}: {
  paused: boolean;
  sendPaused: boolean;
  waiting: number;
  needsCheck: number;
  lastRefusal: PriorityCardProps["lastRefusal"];
  canEdit: boolean;
}) {
  const t = useTranslations("settings.priority.pause");
  const errors = useTranslations("settings.priority.errors");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  function run(action: () => Promise<{ ok: boolean; error?: string }>, done: string) {
    startTransition(async () => {
      const result = await action();
      if (!result.ok) return void toast.error(errors(result.error as "GENERIC"));
      toast.success(done);
      router.refresh();
    });
  }
  return (
    <div
      className={`space-y-4 border-t border-border px-5 py-4 ${paused || sendPaused ? "bg-warning-soft" : ""}`}
      data-testid="priority-pause"
    >
      <div className="space-y-2">
        <p className="flex items-center gap-2 font-semibold">
          <PauseCircle className="size-4 text-gold" aria-hidden />
          {t("title")}
        </p>
        <p className="text-sm text-muted-foreground">{paused ? t("on") : t("off")}</p>
        {canEdit ? (
          <Button
            type="button"
            variant={paused ? "default" : "outline"}
            disabled={pending}
            data-testid="priority-pause-reading"
            onClick={() =>
              run(() => setPriorityPausedAction(!paused), paused ? t("resumed") : t("paused"))
            }
          >
            {paused ? (
              <PlayCircle data-icon="inline-start" />
            ) : (
              <PauseCircle data-icon="inline-start" />
            )}
            {paused ? t("resume") : t("pause")}
          </Button>
        ) : null}
      </div>

      <div className="space-y-2 border-t border-border pt-3">
        <p className="flex items-center gap-2 font-semibold">
          <PauseCircle className="size-4 text-gold" aria-hidden />
          {t("sendTitle")}
        </p>
        <p className="text-sm text-muted-foreground">
          {sendPaused ? t("sendOn") : paused ? t("sendWaitsForReading") : t("sendOff")}
        </p>
        <p className="text-sm font-medium" data-testid="priority-waiting">
          {t("waiting", { count: waiting })}
          {needsCheck > 0 ? ` ${t("needsCheck", { count: needsCheck })}` : ""}
        </p>
        {lastRefusal && waiting > 0 ? (
          <p
            className="rounded-lg border border-border bg-card px-3 py-2 text-xs"
            data-testid="priority-last-refusal"
          >
            <span className="font-semibold">{t("lastRefusal", { at: lastRefusal.at })}</span>{" "}
            <span dir="ltr" className="font-mono break-words">
              {lastRefusal.code} {lastRefusal.words} ({lastRefusal.barcode})
            </span>
          </p>
        ) : null}
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={sendPaused ? "default" : "outline"}
              disabled={pending}
              data-testid="priority-pause-sending"
              onClick={() =>
                run(
                  () => setSendingPausedAction(!sendPaused),
                  sendPaused ? t("sendResumed") : t("sendPausedDone"),
                )
              }
            >
              {sendPaused ? (
                <PlayCircle data-icon="inline-start" />
              ) : (
                <PauseCircle data-icon="inline-start" />
              )}
              {sendPaused ? t("sendResume") : t("sendPause")}
            </Button>
            {!sendPaused && !paused && waiting > 0 ? (
              <Button
                type="button"
                disabled={pending}
                data-testid="priority-send-now"
                onClick={() => run(sendWaitingNowAction, t("sending"))}
              >
                <PlayCircle data-icon="inline-start" />
                {t("sendNow")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs font-semibold tracking-[0.16em] text-gold uppercase">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function ConnectionForm({
  baseUrl: initialUrl,
  hasKey,
  hasPassword,
  onClose,
}: PriorityCardProps & { onClose: () => void }) {
  const t = useTranslations("settings.priority");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<SettingsErrorCode | null>(null);
  const [baseUrl, setBaseUrl] = useState(initialUrl);
  const [apiUser, setApiUser] = useState("");
  const [removeKey, setRemoveKey] = useState(false);
  const [password, setPassword] = useState("");
  const [removePassword, setRemovePassword] = useState(false);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await savePriorityConnectionAction({
        baseUrl,
        // Untouched leaves the saved key and password; typing replaces them; the boxes remove them.
        apiUser: removeKey ? "" : apiUser || undefined,
        password: removePassword ? "" : password || undefined,
      });
      if (!result.ok) return setError(result.error);
      toast.success(t("saved"));
      router.refresh();
      onClose();
    });
  }

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogTitleBlock
        icon={<Settings2 />}
        title={t("editTitle")}
        description={t("editDescription")}
      />
      <form id="priority-form" onSubmit={submit} className="space-y-4" noValidate>
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{t(`errors.${error}`)}</AlertDescription>
          </Alert>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor="priority-url">{t("address")}</Label>
          <Input
            id="priority-url"
            dir="ltr"
            inputMode="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="https://"
            autoComplete="off"
          />
          <p className="text-xs text-muted-foreground">{t("addressHint")}</p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="priority-user">{t("key")}</Label>
          <Input
            id="priority-user"
            type="password"
            dir="ltr"
            value={apiUser}
            onChange={(e) => setApiUser(e.target.value)}
            disabled={removeKey}
            placeholder={hasKey ? t("keyKeep") : undefined}
            autoComplete="new-password"
          />
          <p className="text-xs text-muted-foreground">{t("keyHint")}</p>
          {hasKey ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={removeKey}
                onCheckedChange={(checked) => setRemoveKey(checked === true)}
              />
              {t("keyRemove")}
            </label>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="priority-password">{t("password")}</Label>
          <Input
            id="priority-password"
            type="password"
            dir="ltr"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={removePassword}
            placeholder={hasPassword ? t("passwordKeep") : undefined}
            autoComplete="new-password"
          />
          <p className="text-xs text-muted-foreground">{t("passwordHint")}</p>
          {hasPassword ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={removePassword}
                onCheckedChange={(checked) => setRemovePassword(checked === true)}
              />
              {t("passwordRemove")}
            </label>
          ) : null}
        </div>
      </form>
      <DialogFooter>
        <Button type="button" variant="outline" size="lg" onClick={onClose} disabled={pending}>
          {t("cancel")}
        </Button>
        <Button type="submit" form="priority-form" size="lg" disabled={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
