import type { MailMessage } from "./index";

export interface ResetInput {
  to: string;
  name: string;
  /** The link that opens the "choose a new password" page; works once, for one hour. */
  link: string;
  locale: "he" | "en";
}

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The email a person gets after pressing "Forgot password": a one-hour link to choose a new one. */
export function resetEmail({ to, name, link, locale }: ResetInput): MailMessage {
  const he = locale === "he";
  const subject = he ? "איפוס הסיסמה למערכת המפעל של נורת׳פילד פודס" : "Reset your Northfield Foods password";
  const lines = he
    ? [
        `שלום ${name},`,
        "ביקשת לאפס את הסיסמה שלך למערכת נורת׳פילד פודס.",
        `לבחירת סיסמה חדשה (הקישור תקף לשעה אחת): ${link}`,
        "לא ביקשת? אפשר להתעלם מהמייל, הסיסמה הקיימת ממשיכה לעבוד.",
      ]
    : [
        `Hello ${name},`,
        "You asked to reset your password for the Northfield Foods system.",
        `Choose a new password here (the link works for one hour): ${link}`,
        "Did not ask for this? Ignore this email, your current password keeps working.",
      ];

  const html = `<div dir="${he ? "rtl" : "ltr"}" style="background:#f6f1e9;padding:16px;font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1e1b18">
<div style="max-width:640px;margin:0 auto">
<div style="background:#25221f;border-bottom:3px solid #e2b866;border-radius:12px 12px 0 0;padding:16px 24px;color:#fffaf0;font-weight:bold;font-size:15px">${he ? "נורת׳פילד פודס · מפעל" : "Northfield Foods · Factory System"}</div>
<div style="background:#fffefb;border:1px solid #e4dacb;border-top:0;border-radius:0 0 12px 12px;padding:28px 24px">
<p style="margin:0 0 14px">${escapeHtml(lines[0])}</p>
<p style="margin:0 0 18px">${escapeHtml(lines[1])}</p>
<p style="margin:0 0 20px"><a href="${escapeHtml(link)}" style="display:inline-block;background:#1f6f78;color:#fffaf5;padding:11px 20px;border-radius:8px;text-decoration:none;font-weight:bold">${he ? "בחירת סיסמה חדשה" : "Choose a new password"}</a></p>
<p style="margin:0 0 8px;color:#756b5f;font-size:13px">${he ? "הקישור תקף לשעה אחת ופועל פעם אחת." : "The link works for one hour and only once."}</p>
<p style="margin:0;color:#756b5f;font-size:13px">${escapeHtml(lines[3])}</p>
</div>
</div>
</div>`;

  return { to, subject, text: lines.join("\n"), html };
}
