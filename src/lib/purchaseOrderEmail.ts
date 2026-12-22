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

// The five requests are shown bold, each as its own paragraph.
const BOLD_LABELS = /^(Confirmation of receipt|Stock availability|Pricing|Estimated ship date|Tracking information):/i;

/**
 * Wraps the (possibly edited) plain-text body as the email's HTML. Built from
 * real <p>/<br> tags rather than CSS white-space, because Outlook ignores
 * white-space and would run every line together.
 */
export function purchaseOrderEmailHtml(body: string): string {
  const font = "font-family:'Segoe UI',-apple-system,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1f262b;";
  const para = (inner: string) => `<p style="margin:0 0 14px 0;${font}">${inner}</p>`;
  const render = (line: string) => {
    const m = BOLD_LABELS.exec(line);
    return m ? `<b>${esc(m[0])}</b>${esc(line.slice(m[0].length))}` : esc(line);
  };

  const out: string[] = [];
  let block: string[] = [];
  const flush = () => {
    if (block.length) out.push(para(block.map(render).join("<br>")));
    block = [];
  };
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    if (!line.trim()) flush();
    else if (BOLD_LABELS.test(line)) {
      flush();
      out.push(para(render(line)));
    } else block.push(line);
  }
  flush();

  return `<!doctype html><html><body style="margin:0;padding:16px;background:#ffffff;${font}">${out.join("")}</body></html>`;
}
