import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { sendBrevoEmail, brevoConfigured } from "@/lib/brevo";
import { buildInvoiceEmailHtml } from "@/lib/invoiceEmail";
import { buildInvoicePdf } from "@/lib/invoicePdf";
import { QUOTE_FINE_PRINT } from "@/lib/quoteFinePrint";
import { quoteAsEmailSale, quoteValidUntil } from "@/lib/quoteAsEmailSale";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  to: z.string().trim().email("Enter a valid email address"),
  message: z.string().trim().max(2000).optional(),
});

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
    const { to, message } = bodySchema.parse(await req.json());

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

    await sendBrevoEmail({
      to: [to],
      bcc: ["sales@chefandbeyond.com"],
      subject: `Quote Q-${quote.number} from ${storeName}`,
      html: buildInvoiceEmailHtml({
        sale,
        company,
        message,
        logoUrl: `${req.nextUrl.origin}/logo-email.png`,
        quote: opts,
      }),
      attachments: [
        {
          name: `Quote-Q-${quote.number}.pdf`,
          contentBase64: Buffer.from(await buildInvoicePdf(sale, company, opts)).toString("base64"),
        },
      ],
      replyTo,
    });
    return ok({ sent: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
