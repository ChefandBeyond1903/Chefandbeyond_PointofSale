import "server-only";
import { prisma } from "@/lib/prisma";
import { sendBrevoEmail, brevoConfigured } from "@/lib/brevo";
import { buildInvoiceEmailHtml, invoiceLabel } from "@/lib/invoiceEmail";
import { buildInvoicePdf } from "@/lib/invoicePdf";
import { formatMoney } from "@/lib/money";

/**
 * Emails the customer a "paid in full — $0.00 balance" copy of their invoice, from
 * the POS's sender (sales@chefandbeyond.com), with the paid invoice PDF attached.
 * Called after an online (Pay now) payment settles an invoice. Never throws — a
 * failed email must not affect the payment already recorded. Logged like any
 * other invoice email.
 */
export async function sendPaidInvoiceEmail(opts: {
  saleId: string;
  /** Used when the invoice has no customer email on file (e.g. the email Stripe collected). */
  fallbackTo?: string | null;
  paidCents: number;
  origin: string;
}): Promise<void> {
  try {
    if (!brevoConfigured()) return;
    const sale = await prisma.sale.findUnique({
      where: { id: opts.saleId },
      include: { items: true, salesperson: { select: { name: true } }, customer: { select: { name: true, company: true, phone: true, address: true } } },
    });
    if (!sale) return;
    const to = (sale.customerEmailSnapshot || opts.fallbackTo || "").trim();
    if (!to) return;

    const company = await prisma.company.findUnique({ where: { id: "company" } });
    const replyTo = sale.storeEmailSnapshot || company?.email || undefined;
    const subject = `Invoice ${invoiceLabel(sale)} is paid — thank you!`;

    const log = (status: "SENT" | "FAILED", error = "") =>
      prisma.saleEmailLog
        .create({ data: { saleId: sale.id, toEmail: to, subject, status, error, sentById: sale.cashierId } })
        .catch(() => {});

    try {
      await sendBrevoEmail({
        to: [to],
        bcc: ["sales@chefandbeyond.com"],
        subject,
        html: buildInvoiceEmailHtml({
          sale,
          company,
          heading: "Payment received — thank you!",
          message: `We received your payment of ${formatMoney(opts.paidCents)}. Invoice ${invoiceLabel(sale)} is paid in full and your balance is $0.00.`,
          logoUrl: `${opts.origin}/logo-email.png`,
        }),
        attachments: [
          {
            name: `Invoice-${invoiceLabel(sale).replace(/[^A-Za-z0-9-]/g, "")}-PAID.pdf`,
            contentBase64: Buffer.from(await buildInvoicePdf(sale, company)).toString("base64"),
          },
        ],
        replyTo,
      });
      await log("SENT");
    } catch (err) {
      await log("FAILED", err instanceof Error ? err.message : "Unknown error");
    }
  } catch {
    /* receipts are best-effort */
  }
}
