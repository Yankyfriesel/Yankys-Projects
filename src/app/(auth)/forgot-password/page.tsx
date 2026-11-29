import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { mailConfigured } from "@/server/mail";
import { ForgotPasswordForm } from "./forgot-password-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("auth.forgot");
  return { title: t("title") };
}

export default function ForgotPasswordPage() {
  return <ForgotPasswordForm mailReady={mailConfigured()} />;
}
