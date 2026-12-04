import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { scopeStoreId } from "@/lib/scope";
import { buildPurchaseOrderEmailText, parseEmailList } from "@/lib/purchaseOrderEmail";
import { buildPurchaseOrderPdf } from "@/lib/purchaseOrderPdf";

type Actor = Parameters<typeof scopeStoreId>[0];

/** Loads a purchase order (404 outside the caller's store) with everything its email and PDF need. */
export async function loadPurchaseOrderMail(id: string, actor: Actor) {
  const po = await prisma.purchaseOrder.findUnique({
    where: { id },
    include: {
      items: { orderBy: { sortOrder: "asc" } },
      sale: { select: { number: true, websiteOrderNumber: true } },
    },
  });
  const scoped = scopeStoreId(actor);
  if (!po || (scoped && po.storeId !== scoped)) throw new HttpError(404, "Purchase order not found");

  const company = await prisma.company.findUnique({ where: { id: "company" } });
  // Shipping to anything other than one of our own stores is a drop-ship to a customer.
  const shipToName = po.shipTo.trim();
  const isStore = shipToName
    ? !!(await prisma.store.findFirst({
        where: { name: { equals: shipToName, mode: "insensitive" } },
        select: { id: true },
      }))
    : false;
  const dropShip = !!shipToName && !isStore;

  const to = parseEmailList(po.email);
  const cc = parseEmailList(po.ccBcc).filter((e) => !to.includes(e));
  return {
    po,
    company,
    dropShip,
    to,
    cc,
    subject: `Purchase Order ${po.poNumber} from ${company?.name || "Chef and Beyond"}`,
    body: buildPurchaseOrderEmailText({
      poNumber: po.poNumber,
      lineCount: po.items.length,
      unitCount: po.items.reduce((s, it) => s + it.quantity, 0),
      shipToName,
      shipToAddress: po.shippingAddress,
      dropShip,
      messageToVendor: po.messageToVendor,
      company,
    }),
    attachmentName: `${po.poNumber.replace(/[^A-Za-z0-9-]/g, "")}.pdf`,
  };
}

export async function purchaseOrderPdfFor(m: Awaited<ReturnType<typeof loadPurchaseOrderMail>>) {
  return buildPurchaseOrderPdf({ ...m.po, dropShip: m.dropShip }, m.company);
}
