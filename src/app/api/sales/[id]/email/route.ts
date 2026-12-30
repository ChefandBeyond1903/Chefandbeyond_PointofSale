import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { sendBrevoEmail, brevoConfigured } from "@/lib/brevo";
import { balanceDueCents, buildInvoiceEmailHtml, invoiceLabel } from "@/lib/invoiceEmail";
import { buildInvoicePdf } from "@/lib/invoicePdf";
import { payLinkFor } from "@/lib/payLink";
import { stripeConfigured } from "@/lib/stripe";
import { formatMoney } from "@/lib/money";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  to: z.string().trim().email("Enter a valid email address"),
  message: z.string().trim().max(2000).optional(),
  reminder: z.boolean().optional(),
  // Ask for a deposit rather than the whole balance (Stripe's minimum is $0.50).
  depositCents: z.number().int().min(50, "The smallest online payment is $0.50").optional(),
  // Which ways the Pay button accepts; "none" leaves the button off.
  payMethods: z.enum(["any", "card", "bank", "none"]).default("any"),
});

// Whether outgoing email is set up — lets the UI say so before anyone tries —
// and what's still owed, for choosing a deposit amount.
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
    const sale = await prisma.sale.findUnique({
      where: { id },
      select: { storeId: true, status: true, totalCents: true, amountPaidCents: true },
    });
    const scoped = scopeStoreId(actor);
    if (!sale || (scoped && sale.storeId !== scoped)) throw new HttpError(404, "Invoice not found");
    return ok({ configured: brevoConfigured(), balanceCents: balanceDueCents(sale) });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Emails this invoice to the given address through Brevo.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
    const { to, message, reminder, depositCents, payMethods } = bodySchema.parse(await req.json());

    const sale = await prisma.sale.findUnique({
      where: { id },
      include: { items: true, salesperson: { select: { name: true } }, customer: { select: { name: true, company: true, phone: true, address: true } } },
    });
    const scoped = scopeStoreId(actor);
    if (!sale || (scoped && sale.storeId !== scoped)) throw new HttpError(404, "Invoice not found");

    const balance = balanceDueCents(sale);
    if (reminder && balance <= 0) throw new HttpError(400, "This invoice has nothing left to pay.");

    if (depositCents && depositCents > balance) {
      throw new HttpError(400, `The deposit can't be more than the ${formatMoney(balance)} owed.`);
    }
    const deposit =
      depositCents && depositCents < balance
        ? { amountCents: depositCents, paidBeforeCents: sale.amountPaidCents }
        : undefined;

    const company = await prisma.company.findUnique({ where: { id: "company" } });
    const storeName = sale.storeNameSnapshot || company?.name || "Chef and Beyond";
    const replyTo = sale.storeEmailSnapshot || company?.email || undefined;

    // "Pay now" button — only when Stripe and its webhook are both set up, so a
    // payment made through it is always recorded back on the invoice.
    const method = payMethods === "card" || payMethods === "bank" ? payMethods : undefined;
    const payUrl =
      payMethods !== "none" &&
      sale.status === "INVOICED" &&
      sale.totalCents - sale.amountPaidCents > 0 &&
      stripeConfigured() &&
      process.env.STRIPE_WEBHOOK_SECRET
        ? payLinkFor(req.nextUrl.origin, sale.id, deposit, method)
        : undefined;
    if (deposit && !payUrl) throw new HttpError(400, "Online payments aren't set up, so a deposit can't be requested.");

    const subject = reminder
      ? `Payment reminder: Invoice ${invoiceLabel(sale)} from ${storeName} (${formatMoney(balance)} due)`
      : `Invoice ${invoiceLabel(sale)} from ${storeName}`;
    // Log every attempt (sent or failed) — a logging hiccup never blocks or
    // hides the email itself.
    const log = (status: "SENT" | "FAILED", error = "") =>
      prisma.saleEmailLog
        .create({ data: { saleId: id, toEmail: to, subject, status, error, sentById: actor.id } })
        .catch(() => {});

    try {
      await sendBrevoEmail({
        to: [to],
        bcc: ["sales@chefandbeyond.com"],
        subject,
        html: buildInvoiceEmailHtml({
          sale,
          company,
          message,
          logoUrl: `${req.nextUrl.origin}/logo-email.png`,
          payUrl,
          reminder,
          depositCents: deposit?.amountCents,
          payMethod: method,
          heading: reminder ? "Payment reminder" : undefined,
        }),
        attachments: [
          {
            name: `Invoice-${invoiceLabel(sale).replace(/[^A-Za-z0-9-]/g, "")}.pdf`,
            contentBase64: Buffer.from(await buildInvoicePdf(sale, company)).toString("base64"),
          },
        ],
        replyTo,
      });
    } catch (err) {
      await log("FAILED", err instanceof Error ? err.message : "Unknown error");
      throw err;
    }
    await log("SENT");
    return ok({ sent: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
