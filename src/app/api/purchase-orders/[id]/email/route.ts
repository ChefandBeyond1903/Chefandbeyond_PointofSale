import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { sendBrevoEmail, brevoConfigured } from "@/lib/brevo";
import { buildPurchaseOrderEmailHtml, parseEmailList } from "@/lib/purchaseOrderEmail";
import { buildPurchaseOrderPdf } from "@/lib/purchaseOrderPdf";

type Params = { params: Promise<{ id: string }> };

// Emails this purchase order to the vendor address saved on it (cc'ing its CC line),
// with the PO attached as a PDF.
export async function POST(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const { id } = await params;

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        items: { orderBy: { sortOrder: "asc" } },
        sale: { select: { number: true, websiteOrderNumber: true } },
      },
    });
    const scoped = scopeStoreId(actor);
    if (!po || (scoped && po.storeId !== scoped)) throw new HttpError(404, "Purchase order not found");

    const to = parseEmailList(po.email);
    if (!to.length) throw new HttpError(400, "Add the vendor's email address on the purchase order first.");
    if (!brevoConfigured()) {
      throw new HttpError(503, "Email isn't set up yet — add BREVO_API_KEY and BREVO_SENDER_EMAIL to the server environment.");
    }

    const company = await prisma.company.findUnique({ where: { id: "company" } });
    // Shipping to anything other than one of our own stores is a drop-ship to a customer.
    const shipToName = po.shipTo.trim();
    const isStore = shipToName
      ? !!(await prisma.store.findFirst({ where: { name: { equals: shipToName, mode: "insensitive" } }, select: { id: true } }))
      : false;
    const dropShip = !!shipToName && !isStore;

    const pdf = await buildPurchaseOrderPdf({ ...po, dropShip }, company);
    await sendBrevoEmail({
      to,
      cc: parseEmailList(po.ccBcc).filter((e) => !to.includes(e)),
      subject: `Purchase Order ${po.poNumber} from ${company?.name || "Chef and Beyond"}`,
      html: buildPurchaseOrderEmailHtml({
        poNumber: po.poNumber,
        lineCount: po.items.length,
        unitCount: po.items.reduce((s, it) => s + it.quantity, 0),
        shipToName,
        shipToAddress: po.shippingAddress,
        dropShip,
        messageToVendor: po.messageToVendor,
        company,
      }),
      attachments: [
        {
          name: `${po.poNumber.replace(/[^A-Za-z0-9-]/g, "")}.pdf`,
          contentBase64: Buffer.from(pdf).toString("base64"),
        },
      ],
      replyTo: company?.email || undefined,
    });
    return ok({ sent: true, to });
  } catch (err) {
    return toErrorResponse(err);
  }
}
