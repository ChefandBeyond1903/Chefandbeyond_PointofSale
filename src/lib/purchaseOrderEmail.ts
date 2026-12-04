import { esc } from "@/lib/invoiceEmail";
import type { EmailCompany } from "@/lib/invoiceEmail";

/** Splits a "a@x.com, b@y.com; c@z.com" field into valid addresses. */
export function parseEmailList(s: string): string[] {
  return s
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

/** The default, editable plain-text body of the purchase order email. */
export function buildPurchaseOrderEmailText(opts: { senderName: string; company: EmailCompany }): string {
  const { senderName, company } = opts;
  const contact = [company?.phone, company?.email].filter(Boolean).join(" | ");
  return [
    "Please find our order attached. We'd appreciate your help with the following:",
    "",
    "Confirmation of receipt: please reply to confirm you've received this email and our order.",
    "Stock availability: please confirm the items are in stock, or let us know of any backorders.",
    "Pricing: please confirm current pricing and let us know of any promotions or discounts that apply.",
    "Estimated ship date: please send the expected ship date once it's available.",
    "Tracking information: once the order ships, please send the carrier name and tracking number.",
    "",
    "Thank you for your prompt attention. We look forward to your confirmation.",
    "",
    "Best regards,",
    ...(senderName ? [senderName] : []),
    company?.name || "Chef and Beyond",
    ...(contact ? [contact] : []),
  ].join("\n");
}

/** Wraps the (possibly edited) plain-text body as the email's HTML. */
export function purchaseOrderEmailHtml(body: string): string {
  return `<!doctype html><html><body style="margin:0;padding:16px;background:#ffffff;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1f262b;white-space:pre-wrap;">${esc(body)}</body></html>`;
}
