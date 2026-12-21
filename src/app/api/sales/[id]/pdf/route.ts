import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { toErrorResponse } from "@/lib/api";
import { invoiceLabel } from "@/lib/invoiceEmail";
import { buildInvoicePdf } from "@/lib/invoicePdf";

type Params = { params: Promise<{ id: string }> };

// The invoice as a PDF — opens in the phone's own viewer, which can print/share
// it (browsers can't always print a web page from a home-screen app).
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
    const sale = await prisma.sale.findUnique({
      where: { id },
      include: { items: true, salesperson: { select: { name: true } }, customer: { select: { name: true, company: true, phone: true, address: true } } },
    });
    const scoped = scopeStoreId(actor);
    if (!sale || (scoped && sale.storeId !== scoped)) throw new HttpError(404, "Invoice not found");
    const company = await prisma.company.findUnique({ where: { id: "company" } });
    const pdf = await buildInvoicePdf(sale, company);
    const name = `Invoice-${invoiceLabel(sale).replace(/[^A-Za-z0-9-]/g, "")}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="${name}"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
