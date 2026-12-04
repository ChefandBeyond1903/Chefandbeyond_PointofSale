import { NextRequest } from "next/server";
import { requireScopedRole } from "@/lib/scope";
import { toErrorResponse } from "@/lib/api";
import { loadPurchaseOrderMail, purchaseOrderPdfFor } from "@/lib/purchaseOrderMail";

type Params = { params: Promise<{ id: string }> };

// The purchase order as the PDF the vendor receives (used by the send preview).
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const { id } = await params;
    const m = await loadPurchaseOrderMail(id, actor);
    const pdf = await purchaseOrderPdfFor(m);
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${m.attachmentName}"`,
      },
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
