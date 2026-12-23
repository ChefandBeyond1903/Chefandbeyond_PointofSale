import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { toErrorResponse } from "@/lib/api";
import { buildConsignmentPdf } from "@/lib/consignmentPdf";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
    const a = await prisma.consignmentAgreement.findUnique({
      where: { id },
      include: { consignor: true, items: { orderBy: { id: "asc" } } },
    });
    const scoped = scopeStoreId(actor);
    if (!a || (scoped && a.storeId !== scoped)) throw new HttpError(404, "Agreement not found");
    const company = await prisma.company.findUnique({ where: { id: "company" } });
    const pdf = await buildConsignmentPdf(a, company);
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `inline; filename="Consignment-CON-${a.number}.pdf"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
