import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { toErrorResponse } from "@/lib/api";
import { buildInvoicePdf } from "@/lib/invoicePdf";
import { QUOTE_FINE_PRINT } from "@/lib/quoteFinePrint";
import { quoteAsEmailSale, quoteValidUntil } from "@/lib/quoteAsEmailSale";

type Params = { params: Promise<{ id: string }> };

// The quote as a PDF (same file that is attached to the quote email).
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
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
    const pdf = await buildInvoicePdf(quoteAsEmailSale(quote), company, {
      validUntil: quoteValidUntil(quote.createdAt),
      finePrint: QUOTE_FINE_PRINT,
    });
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="Quote-Q-${quote.number}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
