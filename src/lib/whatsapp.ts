/**
 * A phone number as WhatsApp wants it: digits only, with the country code. An Israeli number
 * typed with its leading 0 gets 972 instead. Null when it is not a phone number; "" when empty.
 */
export function whatsappNumber(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed === "") return "";
  if (!/^\+?[\d\s()-]+$/.test(trimmed)) return null;
  let digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = `972${digits.slice(1)}`;
  return digits.length >= 9 && digits.length <= 15 ? digits : null;
}
