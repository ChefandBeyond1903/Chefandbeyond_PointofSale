import { cleanWebsiteOrderNumber } from "@/lib/websiteOrderNumber";
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { ok, toErrorResponse } from "@/lib/api";
import { createPurchaseOrderRecord, findPoNumberConflict } from "@/lib/purchaseOrder";
import { purchaseOrderFormSchema } from "@/lib/validation";
import { requireWebsiteKey, websiteIntegrationUser } from "@/lib/websiteAuth";

const WEBSITE_STORE = "Chef and Beyond - Website";

const poSchema = z.object({
  // The website's PO number — the idempotency key: sending the same one twice
  // returns the existing purchase order instead of creating a second.
  poNumber: z.string().trim().min(1).max(60),
  vendor: z.string().trim().min(1).max(120),
  email: z.string().trim().max(300).default(""),
  ccBcc: z.string().trim().max(300).default(""),
  poDate: z.string().trim().optional(),
  terms: z.string().trim().max(40).default(""),
  shipVia: z.string().trim().max(200).default(""),
  shipTo: z.string().trim().max(200).default(""),
  shippingAddress: z.string().trim().max(1000).default(""),
  messageToVendor: z.string().trim().max(2000).default(""),
  memo: z.string().trim().max(2000).default(""),
  // The website order this PO fulfils (its order number), to link it to that invoice.
  orderNumber: z.string().trim().max(120).transform(cleanWebsiteOrderNumber).optional(),
  shippingCents: z.number().int().min(0).default(0),
  dropShipFeeCents: z.number().int().min(0).default(0),
  taxCents: z.number().int().min(0).default(0),
  items: z
    .array(
      z.object({
        sku: z.string().trim().max(120).default(""),
        name: z.string().trim().min(1).max(300),
        description: z.string().trim().max(1000).default(""),
        quantity: z.number().int().min(1),
        unitCostCents: z.number().int().min(0),
      }),
    )
    .min(1),
});

// Website -> POS: a purchase order created on the website is created here too.
export async function POST(req: NextRequest) {
  try {
    requireWebsiteKey(req);
    const p = poSchema.parse(await req.json());
    const user = await websiteIntegrationUser();

    // Already synced (same PO number, ignoring case and punctuation).
    const existing = await findPoNumberConflict(p.poNumber);
    if (existing) return ok({ alreadyExists: true, purchaseOrder: { id: existing.id, poNumber: existing.poNumber } });

    // Link to the invoice this PO fulfils, and each line to a POS product by SKU.
    const sale = p.orderNumber
      ? await prisma.sale.findFirst({
          where: { websiteOrderNumber: { equals: p.orderNumber, mode: "insensitive" } },
          select: { id: true },
        })
      : null;
    const skus = [...new Set(p.items.map((i) => i.sku).filter(Boolean))];
    const products = skus.length
      ? await prisma.product.findMany({
          where: { OR: skus.map((sku) => ({ sku: { equals: sku, mode: "insensitive" as const } })) },
          select: { id: true, sku: true },
        })
      : [];
    const bySku = new Map(products.map((x) => [x.sku.toLowerCase(), x.id]));

    const form = purchaseOrderFormSchema.parse({
      vendor: p.vendor,
      status: "OPEN",
      poNumber: p.poNumber,
      email: p.email,
      ccBcc: p.ccBcc,
      ...(p.poDate ? { poDate: p.poDate } : {}),
      terms: p.terms,
      shipVia: p.shipVia,
      shipTo: p.shipTo,
      shippingAddress: p.shippingAddress,
      messageToVendor: p.messageToVendor,
      memo: p.memo,
      shippingCents: p.shippingCents,
      dropShipFeeCents: p.dropShipFeeCents,
      taxCents: p.taxCents,
      itemLines: p.items.map((i) => ({
        productId: i.sku ? (bySku.get(i.sku.toLowerCase()) ?? null) : null,
        productService: i.name,
        sku: i.sku,
        description: i.description,
        quantity: i.quantity,
        rateCents: i.unitCostCents,
      })),
    });

    // Website purchase orders belong to the Website store, like its orders.
    const store = await prisma.store.findFirst({ where: { name: WEBSITE_STORE }, select: { id: true } });
    if (!store) throw new HttpError(503, `The "${WEBSITE_STORE}" store doesn't exist in the POS.`);

    const po = await createPurchaseOrderRecord(form, { userId: user.id, storeId: store.id, saleId: sale?.id ?? null });
    return ok({ alreadyExists: false, purchaseOrder: { id: po.id, poNumber: po.poNumber } }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}
