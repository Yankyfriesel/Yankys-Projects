import type { MailMessage } from "./index";

export interface WelcomeInput {
  to: string;
  name: string;
  temporaryPassword: string;
  /** The address of the system, for example https://app.example.com */
  appUrl: string;
  locale: "he" | "en";
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The email a new user gets: the link to sign in, the email to sign in with and the temporary password. */
export function welcomeEmail({
  to,
  name,
  temporaryPassword,
  appUrl,
  locale,
}: WelcomeInput): MailMessage {
  const link = `${appUrl.replace(/\/+$/, "")}/login`;
  const he = locale === "he";

  const subject = he
    ? "פרטי הכניסה שלך למערכת המפעל של נורת׳פילד פודס"
    : "Your sign-in details for Northfield Foods";
  const lines = he
    ? [
        `שלום ${name},`,
        "נפתח עבורך משתמש במערכת נורת׳פילד פודס.",
        `קישור להתחברות: ${link}`,
        `אימייל: ${to}`,
        `סיסמה זמנית: ${temporaryPassword}`,
        "בכניסה הראשונה תתבקש/י לבחור סיסמה חדשה. אל תעביר/י את הסיסמה הזמנית הלאה.",
      ]
    : [
        `Hello ${name},`,
        "A user was created for you in the Northfield Foods system.",
        `Sign in here: ${link}`,
        `Email: ${to}`,
        `Temporary password: ${temporaryPassword}`,
        "You will be asked to choose a new password the first time you sign in. Do not share the temporary password.",
      ];

  // The look follows the system: dark header band with a accent line, a warm card, the red button.
  const html = `<div dir="${he ? "rtl" : "ltr"}" style="background:#f6f1e9;padding:16px;font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1e1b18">
<div style="max-width:640px;margin:0 auto">
<div style="background:#25221f;border-bottom:3px solid #e2b866;border-radius:12px 12px 0 0;padding:16px 24px;color:#fffaf0;font-weight:bold;font-size:15px">${he ? "נורת׳פילד פודס · מפעל" : "Northfield Foods · Factory System"}</div>
<div style="background:#fffefb;border:1px solid #e4dacb;border-top:0;border-radius:0 0 12px 12px;padding:28px 24px">
<p style="margin:0 0 14px">${escapeHtml(lines[0])}</p>
<p style="margin:0 0 18px">${escapeHtml(lines[1])}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#1f6f78;color:#fffaf5;padding:11px 20px;border-radius:8px;text-decoration:none;font-weight:bold">${he ? "כניסה למערכת" : "Sign in"}</a></p>
<p style="margin:0 0 20px">${he ? "אימייל" : "Email"}: <b dir="ltr">${escapeHtml(to)}</b><br>${he ? "סיסמה זמנית" : "Temporary password"}: <b dir="ltr" style="font-family:monospace;font-size:17px;color:#1f6f78">${escapeHtml(temporaryPassword)}</b></p>
<p style="margin:0;color:#756b5f;font-size:13px">${escapeHtml(lines[5])}</p>
</div>
</div>
</div>`;

  return { to, subject, text: lines.join("\n"), html };
}
