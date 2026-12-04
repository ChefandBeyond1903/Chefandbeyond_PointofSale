import { formatMoney } from "@/lib/money";
import { esc, dateOnly, BUSINESS_HOURS } from "@/lib/invoiceEmail";
import type { EmailCompany } from "@/lib/invoiceEmail";

export type EmailPurchaseOrder = {
  poNumber: string;
  vendor: string;
  poDate: Date;
  dueDate: Date | null;
  terms: string;
  shipVia: string;
  shipTo: string;
  shippingAddress: string;
  shippingCents: number;
  dropShipFeeCents: number;
  taxCents: number;
  subtotalCents: number;
  messageToVendor: string;
  items: { quantity: number; nameSnapshot: string; skuSnapshot: string; description: string; unitCostCents: number; lineCostCents: number }[];
};

const NAVY = "#1f2a3c";
const GREEN = "#3d8b2f";

/** Splits a "a@x.com, b@y.com; c@z.com" field into valid addresses. */
export function parseEmailList(s: string): string[] {
  return s
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

/** A self-contained, inline-styled HTML email for one purchase order. */
export function buildPurchaseOrderEmailHtml(opts: {
  po: EmailPurchaseOrder;
  company: EmailCompany;
  logoUrl?: string;
}): string {
  const { po, company, logoUrl } = opts;
  const companyName = company?.name || "Chef and Beyond";
  const shipTo = po.shippingAddress || po.shipTo;

  const itemRows = po.items
    .map(
      (it) =>
        `<tr><td style="padding:10px 0;border-bottom:1px solid #eef0f3;">${it.quantity} × ${esc(it.nameSnapshot)}` +
        (it.skuSnapshot ? `<div style="font-size:12px;color:#8b93a1;margin-top:2px;">SKU: ${esc(it.skuSnapshot)}</div>` : "") +
        (it.description ? `<div style="font-size:12px;color:#8b93a1;margin-top:2px;">${esc(it.description)}</div>` : "") +
        `<div style="font-size:12px;color:#8b93a1;margin-top:2px;">${formatMoney(it.unitCostCents)} each</div></td>` +
        `<td style="padding:10px 0;border-bottom:1px solid #eef0f3;text-align:right;vertical-align:top;white-space:nowrap;font-weight:600;">${formatMoney(it.lineCostCents)}</td></tr>`,
    )
    .join("");

  const row = (label: string, cents: number, bold = false) =>
    `<tr><td style="padding:4px 0;color:${bold ? NAVY : "#52525b"};${bold ? "font-weight:700;font-size:15px;" : ""}">${label}</td>` +
    `<td style="padding:4px 0;text-align:right;color:${bold ? NAVY : "#52525b"};${bold ? "font-weight:700;font-size:15px;" : ""}">${formatMoney(cents)}</td></tr>`;

  const details = [
    `PO date: <strong>${dateOnly(po.poDate)}</strong>`,
    po.dueDate ? `Due: <strong>${dateOnly(po.dueDate)}</strong>` : "",
    po.terms ? `Terms: <strong>${esc(po.terms)}</strong>` : "",
    po.shipVia ? `Ship via: <strong>${esc(po.shipVia)}</strong>` : "",
  ].filter(Boolean);

  const sigLines = [companyName, company?.address, ...BUSINESS_HOURS].filter(Boolean) as string[];

  return `<!doctype html><html><body style="margin:0;padding:0;background:#f3f5f8;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#27303f;">
<div style="max-width:640px;margin:0 auto;padding:24px 12px;">
<div style="background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 2px 12px rgba(31,42,60,0.08);">
<div style="height:6px;background:${GREEN};"></div>
<div style="padding:28px 32px 8px;text-align:center;">
${logoUrl ? `<img src="${esc(logoUrl)}" alt="${esc(companyName)}" width="220" style="display:block;margin:0 auto;max-width:220px;height:auto;border:0;">` : `<div style="font-size:22px;font-weight:700;color:${NAVY};">${esc(companyName)}</div>`}
<h1 style="margin:18px 0 6px;font-size:26px;line-height:1.2;color:${NAVY};">Purchase Order ${esc(po.poNumber)}</h1>
<div style="color:#52525b;">${details.join(" &nbsp;·&nbsp; ")}</div>
</div>

<div style="padding:12px 32px 8px;">
<p style="margin:0 0 12px;">Hello ${esc(po.vendor)},</p>
<p style="margin:0 0 12px;">Please find our purchase order below. Kindly confirm receipt and let us know the expected ship date.</p>
${po.messageToVendor ? `<p style="margin:0 0 12px;white-space:pre-line;">${esc(po.messageToVendor)}</p>` : ""}
${shipTo ? `<div style="margin:0 0 12px;"><div style="font-size:11px;letter-spacing:1.5px;font-weight:700;color:#8b93a1;margin-bottom:2px;">SHIP TO</div><div style="white-space:pre-line;">${esc(shipTo)}</div></div>` : ""}
</div>

<div style="padding:8px 32px 8px;">
<div style="font-size:11px;letter-spacing:1.5px;font-weight:700;color:#8b93a1;margin-bottom:4px;">ITEMS</div>
<table style="width:100%;border-collapse:collapse;">${itemRows}</table>
<table style="width:100%;border-collapse:collapse;margin-top:10px;">
${po.shippingCents > 0 ? row("Shipping", po.shippingCents) : ""}
${po.dropShipFeeCents > 0 ? row("Drop-ship fee", po.dropShipFeeCents) : ""}
${po.taxCents > 0 ? row("Tax", po.taxCents) : ""}
${row("Total", po.subtotalCents, true)}
</table>
</div>

<div style="padding:20px 32px 28px;">
<p style="margin:0 0 4px;">Thank you,</p>
<p style="margin:0;font-weight:700;color:${NAVY};">${sigLines.map(esc).join("<br>")}</p>
</div>
</div>
</div></body></html>`;
}
