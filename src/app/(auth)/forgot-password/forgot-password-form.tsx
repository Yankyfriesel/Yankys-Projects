"use client";

import { Mail } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth-client";

/**
 * Asks for the email and always answers the same ("if it is registered, a link was sent"), so
 * nobody can use this page to find out who has an account. Without a mail account set up it says
 * to ask the manager instead of pretending to send.
 */
export function ForgotPasswordForm({ mailReady }: { mailReady: boolean }) {
  const t = useTranslations("auth.forgot");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<"rateLimited" | "generic" | null>(null);
  const [pending, startTransition] = useTransition();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    if (!email) return;
    setError(null);
    startTransition(async () => {
      const result = await authClient.requestPasswordReset({
        email,
        redirectTo: "/reset-password",
      });
      if (result.error) {
        setError(result.error.status === 429 ? "rateLimited" : "generic");
        return;
      }
      setSent(true);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-3xl">{t("title")}</CardTitle>
        <CardDescription>{mailReady ? t("subtitle") : t("noMail")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {sent ? (
          <Alert data-testid="reset-sent">
            <AlertDescription>{t("sent")}</AlertDescription>
          </Alert>
        ) : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{t(`errors.${error}`)}</AlertDescription>
          </Alert>
        ) : null}

        {mailReady && !sent ? (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <div className="space-y-2">
              <Label htmlFor="email">{t("email")}</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                inputMode="email"
                dir="ltr"
                required
                autoFocus
              />
            </div>
            <Button type="submit" className="w-full" size="lg" disabled={pending}>
              <Mail data-icon="inline-start" />
              {t("submit")}
            </Button>
          </form>
        ) : null}

        <div className="flex justify-center">
          <Link
            href="/login"
            className="inline-block py-3 text-sm text-primary underline-offset-4 hover:underline"
          >
            {t("back")}
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
