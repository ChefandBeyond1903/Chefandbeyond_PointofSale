import { esc } from "@/lib/invoiceEmail";
import type { EmailCompany } from "@/lib/invoiceEmail";

/** Splits a "a@x.com, b@y.com; c@z.com" field into valid addresses. */
export function parseEmailList(s: string): string[] {
  return s
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
}

const oneLine = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(", ");

/** The default, editable plain-text body of the purchase order email. */
export function buildPurchaseOrderEmailText(opts: {
  poNumber: string;
  lineCount: number;
  unitCount: number;
  shipToName: string;
  shipToAddress: string;
  dropShip: boolean;
  messageToVendor: string;
  company: EmailCompany;
}): string {
  const { poNumber, lineCount, unitCount, shipToName, shipToAddress, dropShip, messageToVendor, company } = opts;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  const shipTo = [shipToName, oneLine(shipToAddress)].filter(Boolean).join(" — ");
  const shipLine = dropShip
    ? `Drop-ship directly to the customer${shipTo ? `: ${shipTo}` : " address on the attached PO"}`
    : shipTo || "See the attached PO";

  const contact = [company?.phone, company?.email].filter(Boolean).join(" · ");
  return [
    "Please find our purchase order attached as a PDF.",
    "",
    "ORDER SUMMARY",
    `  - PO number: ${poNumber}`,
    `  - Items: ${plural(lineCount, "line")} / ${plural(unitCount, "unit")}`,
    `  - Ship to: ${shipLine}`,
    ...(messageToVendor.trim() ? ["", "MESSAGE FROM US", ...messageToVendor.trim().split(/\r?\n/).map((l) => `  ${l}`)] : []),
    "",
    "PLEASE CONFIRM",
    "  1. Stock availability and current pricing",
    "  2. Estimated ship date",
    "  3. Carrier and tracking number once the order ships",
    "",
    "Thank you,",
    "Chef & Beyond Purchasing",
    ...(contact ? [contact] : []),
  ].join("\n");
}

/** Wraps the (possibly edited) plain-text body as the email's HTML. */
export function purchaseOrderEmailHtml(body: string): string {
  return `<!doctype html><html><body style="margin:0;padding:16px;background:#ffffff;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.55;color:#1f262b;white-space:pre-wrap;">${esc(body)}</body></html>`;
}
