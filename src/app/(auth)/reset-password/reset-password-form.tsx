"use client";

import { KeyRound } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { PasswordInput } from "@/components/password-input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

type ResetError = "tooShort" | "mismatch" | "rateLimited" | "expired" | "generic";

const linkClass = "inline-block py-3 text-sm text-primary underline-offset-4 hover:underline";

/** The page the emailed link opens. A missing, used or expired link says so and offers a new one. */
export function ResetPasswordForm({ token }: { token: string | null }) {
  const t = useTranslations("auth.reset");
  const [error, setError] = useState<ResetError | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword") ?? "");
    const confirm = String(form.get("confirmPassword") ?? "");
    if (!newPassword) return setError("tooShort");
    if (newPassword !== confirm) return setError("mismatch");
    setError(null);
    startTransition(async () => {
      const result = await authClient.resetPassword({ newPassword, token });
      if (result.error) {
        const code = result.error.code ?? "";
        if (result.error.status === 429) setError("rateLimited");
        else if (code === "INVALID_TOKEN") setError("expired");
        else if (code.startsWith("PASSWORD_")) setError("tooShort");
        else setError("generic");
        return;
      }
      setDone(true);
    });
  }

  const invalid = !token || error === "expired";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-3xl">{t("title")}</CardTitle>
        <CardDescription>
          {done ? t("done") : invalid ? t("expired") : t("subtitle")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && !invalid ? (
          <Alert variant="destructive">
            <AlertDescription>{t(`errors.${error}`)}</AlertDescription>
          </Alert>
        ) : null}

        {!done && !invalid ? (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="newPassword">{t("new")}</Label>
              <PasswordInput
                id="newPassword"
                name="newPassword"
                autoComplete="new-password"
                dir="ltr"
                required
                autoFocus
              />
              <p className="text-xs text-muted-foreground">{t("rules")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">{t("confirm")}</Label>
              <PasswordInput
                id="confirmPassword"
                name="confirmPassword"
                autoComplete="new-password"
                dir="ltr"
                required
              />
            </div>
            <Button type="submit" className="w-full" size="lg" disabled={pending}>
              <KeyRound data-icon="inline-start" />
              {t("submit")}
            </Button>
          </form>
        ) : null}

        <div className="flex justify-center">
          {done ? (
            <Link href="/login" className={linkClass}>
              {t("toLogin")}
            </Link>
          ) : invalid ? (
            <Link href="/forgot-password" className={linkClass}>
              {t("askAgain")}
            </Link>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
