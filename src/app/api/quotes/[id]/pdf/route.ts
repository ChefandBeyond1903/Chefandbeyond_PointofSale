import { NextRequest, NextResponse } from "next/server";
import { appendSpecSheets, fetchSpecSheets } from "@/lib/specSheets";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { toErrorResponse } from "@/lib/api";
import { buildInvoicePdf } from "@/lib/invoicePdf";
import { QUOTE_FINE_PRINT } from "@/lib/quoteFinePrint";
import { quoteAsEmailSale, quoteValidUntil } from "@/lib/quoteAsEmailSale";

type Params = { params: Promise<{ id: string }> };

// The quote as a PDF (same file that is attached to the quote email).
// ?specs=1 appends each item's spec sheet (from chefandbeyond.com) after the quote.
export async function GET(req: NextRequest, { params }: Params) {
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
    const wantSpecs = req.nextUrl.searchParams.get("specs") === "1";
    let body: Uint8Array = pdf;
    let missing: string[] = [];
    if (wantSpecs) {
      const r = await fetchSpecSheets(quote.items.map((i) => i.skuSnapshot));
      missing = r.missing;
      body = await appendSpecSheets(pdf, r.sheets);
    }
    // A combined file near the platform's 4.5MB buffered-response limit is
    // streamed out instead; smaller ones are sent normally.
    const payload: BodyInit = body.length > 4_000_000
      ? new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(body);
            controller.close();
          },
        })
      : Buffer.from(body);
    return new NextResponse(payload, {
      headers: {
        ...(missing.length ? { "x-specsheets-missing": missing.join(",").slice(0, 500) } : {}),
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="Quote-Q-${quote.number}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
