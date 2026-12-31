import { cleanWebsiteOrderNumber } from "@/lib/websiteOrderNumber";
import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { ok, toErrorResponse } from "@/lib/api";
import { createSale } from "@/lib/createSale";
import { requireWebsiteKey, websiteIntegrationUser } from "@/lib/websiteAuth";

const WEBSITE_STORE = "Chef and Beyond - Website";

const orderSchema = z.object({
  // The website's own order number — the idempotency key: sending the same one
  // twice returns the existing invoice instead of creating a second.
  orderNumber: z.string().trim().min(1).max(120).transform(cleanWebsiteOrderNumber),
  // When the order was placed (ISO date or datetime). Defaults to now.
  orderDate: z.string().trim().optional(),
  customer: z.object({
    name: z.string().trim().min(1).max(160),
    company: z.string().trim().max(160).default(""),
    email: z.string().trim().max(200).default(""),
    phone: z.string().trim().max(60).default(""),
    street: z.string().trim().max(200).default(""),
    city: z.string().trim().max(120).default(""),
    state: z.string().trim().max(2).default(""),
    zip: z.string().trim().max(12).default(""),
  }),
  // Where it ships, if different from the customer's address (one line).
  shipToAddress: z.string().trim().max(400).optional(),
  items: z
    .array(
      z.object({
        sku: z.string().trim().min(1).max(120),
        quantity: z.number().int().min(1).max(9999),
        unitPriceCents: z.number().int().min(0),
      }),
    )
    .min(1),
  shippingCents: z.number().int().min(0).default(0),
  // Sales tax the website already collected, and the 2-letter state it was for.
  taxCents: z.number().int().min(0).default(0),
  taxState: z.string().trim().length(2),
  // The Stripe PaymentIntent of the FINAL full charge (status "succeeded"). The POS
  // checks it with Stripe — it must be paid and equal the order total exactly.
  stripePaymentIntentId: z.string().trim().min(1).max(80),
  note: z.string().trim().max(500).optional(),
  // Validate everything and stop before writing.
  dryRun: z.boolean().default(false),
});

// Website -> POS: an order that has been charged in full becomes a paid invoice on
// the "Chef and Beyond - Website" store, drawing that store's stock down.
export async function POST(req: NextRequest) {
  try {
    requireWebsiteKey(req);
    const o = orderSchema.parse(await req.json());
    const user = await websiteIntegrationUser();

    const store = await prisma.store.findFirst({ where: { name: WEBSITE_STORE }, select: { id: true } });
    if (!store) throw new HttpError(503, `The "${WEBSITE_STORE}" store doesn't exist in the POS.`);

    const existing = await prisma.sale.findFirst({
      where: { storeId: store.id, websiteOrderNumber: { equals: o.orderNumber, mode: "insensitive" } },
      select: { id: true, number: true },
    });
    if (existing) return ok({ alreadyExists: true, sale: existing });

    // Match the order's SKUs to POS products; anything unknown is reported together.
    const skus = [...new Set(o.items.map((i) => i.sku))];
    const products = await prisma.product.findMany({
      where: { OR: skus.map((sku) => ({ sku: { equals: sku, mode: "insensitive" as const } })) },
      select: { id: true, sku: true },
    });
    const bySku = new Map(products.map((p) => [p.sku.toLowerCase(), p.id]));
    const missing = skus.filter((s) => !bySku.has(s.toLowerCase()));
    if (missing.length) {
      throw new HttpError(422, `These SKUs aren't in the POS yet: ${missing.join(", ")}. Add them, then resend the order.`);
    }

    const res = await createSale(user, {
      dryRun: o.dryRun,
      storeId: store.id,
      websiteOrderNumber: o.orderNumber,
      ...(o.orderDate ? { saleDate: o.orderDate } : {}),
      customer: o.customer,
      ...(o.shipToAddress ? { shipToAddress: o.shipToAddress } : {}),
      items: o.items.map((i) => ({
        productId: bySku.get(i.sku.toLowerCase())!,
        quantity: i.quantity,
        unitPriceCents: i.unitPriceCents,
      })),
      shippingCents: o.shippingCents,
      manualTaxCents: o.taxCents,
      taxState: o.taxState.toUpperCase(),
      paymentMethod: "CARD",
      stripePaymentIntentId: o.stripePaymentIntentId,
      ...(o.note ? { note: o.note } : {}),
    });
    const json = (await res.json()) as { sale?: { id: string; number: number }; totalCents?: number };
    if (o.dryRun) return ok({ dryRun: true, valid: true, totalCents: json.totalCents });
    return ok({ alreadyExists: false, sale: { id: json.sale!.id, number: json.sale!.number } }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}
