import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { appendSpecSheets, fetchSpecSheets } from "@/lib/specSheets";
import { sendBrevoEmail, brevoConfigured } from "@/lib/brevo";
import { buildInvoiceEmailHtml } from "@/lib/invoiceEmail";
import { buildInvoicePdf } from "@/lib/invoicePdf";
import { QUOTE_FINE_PRINT } from "@/lib/quoteFinePrint";
import { quoteAsEmailSale, quoteValidUntil } from "@/lib/quoteAsEmailSale";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  to: z.string().trim().email("Enter a valid email address"),
  message: z.string().trim().max(2000).optional(),
  // Append each item's spec sheet (from chefandbeyond.com) after the quote.
  specSheets: z.boolean().optional(),
});

// Mail providers cap total attachment size; past this the spec sheets go as links.
const MAX_ATTACH_BYTES = 3_500_000;

// Whether outgoing email is set up — lets the UI say so before anyone tries.
export async function GET() {
  try {
    await requireScopedUser();
    return ok({ configured: brevoConfigured() });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Emails this quote (with a PDF copy attached) through Brevo.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
    const { to, message, specSheets } = bodySchema.parse(await req.json());

    const quote = await prisma.quote.findUnique({
      where: { id },
      include: {
        items: true,
        createdBy: { select: { name: true } },
        customer: { select: { name: true, company: true, phone: true, address: true } },
      },
    });
    const scoped = scopeStoreId(actor);
    if (!quote || (scoped && quote.storeId !== scoped)) throw new HttpError(404, "Quote not found");

    const company = await prisma.company.findUnique({ where: { id: "company" } });
    const storeName = quote.storeNameSnapshot || company?.name || "Chef and Beyond";
    const replyTo = company?.email || undefined;
    const sale = quoteAsEmailSale(quote);
    const opts = { validUntil: quoteValidUntil(quote.createdAt), finePrint: QUOTE_FINE_PRINT };

    let pdf: Uint8Array = await buildInvoicePdf(sale, company, opts);
    let specInfo: { included: number; missing: string[]; asLinks: boolean } | undefined;
    let emailMessage = message;
    if (specSheets) {
      const r = await fetchSpecSheets(quote.items.map((i) => i.skuSnapshot));
      const merged = await appendSpecSheets(pdf, r.sheets);
      const asLinks = merged.length > MAX_ATTACH_BYTES && r.sheets.length > 0;
      if (asLinks) {
        // Too big to attach — keep the quote PDF small and link each spec sheet.
        const links = r.sheets.map((s) => `${s.sku}: ${s.url}`).join("\n");
        emailMessage = [message, "Spec sheets:", links].filter(Boolean).join("\n\n");
      } else {
        pdf = merged;
      }
      specInfo = { included: r.sheets.length, missing: r.missing, asLinks };
    }

    const subject = `Quote Q-${quote.number} from ${storeName}`;
    // Log every attempt (sent or failed) — a logging hiccup never blocks the email.
    const log = (status: "SENT" | "FAILED", error = "") =>
      prisma.quoteEmailLog
        .create({ data: { quoteId: id, toEmail: to, subject, status, error, sentById: actor.id } })
        .catch(() => {});
    try {
    await sendBrevoEmail({
      to: [to],
      bcc: ["sales@chefandbeyond.com"],
      subject,
      html: buildInvoiceEmailHtml({
        sale,
        company,
        message: emailMessage,
        logoUrl: `${req.nextUrl.origin}/logo-email.png`,
        quote: opts,
      }),
      attachments: [
        {
          name: `Quote-Q-${quote.number}.pdf`,
          contentBase64: Buffer.from(pdf).toString("base64"),
        },
      ],
      replyTo,
    });
    } catch (err) {
      await log("FAILED", err instanceof Error ? err.message : "Unknown error");
      throw err;
    }
    await log("SENT");
    return ok({ sent: true, specSheets: specInfo });
  } catch (err) {
    return toErrorResponse(err);
  }
}
