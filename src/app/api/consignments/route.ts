import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole, requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { CONSIGNMENT_CATEGORY, CONSIGNMENT_VENDOR, consignorShareCents, suggestedReductionPct, needsConsignorDecision } from "@/lib/consignment";

const createSchema = z.object({
  consignorId: z.string().min(1, "Pick a consignor"),
  commissionBps: z.number().int().min(0).max(10000),
  agreementDate: z.string().optional(),
  notes: z.string().trim().max(2000).default(""),
  storeId: z.string().optional(),
  items: z
    .array(
      z.object({
        modelNumber: z.string().trim().max(120).default(""),
        description: z.string().trim().min(1, "Every item needs a description").max(500),
        quantity: z.number().int().min(1).max(9999),
        priceCents: z.number().int().min(0),
      }),
    )
    .min(1, "Add at least one item"),
});

export async function GET() {
  try {
    const actor = await requireScopedUser();
    const scoped = scopeStoreId(actor);
    const agreements = await prisma.consignmentAgreement.findMany({
      where: scoped ? { storeId: scoped } : {},
      orderBy: { number: "desc" },
      include: {
        consignor: { select: { id: true, name: true } },
        items: { select: { quantity: true, priceCents: true, productId: true, product: { select: { priceCents: true } } } },
        payouts: { select: { amountCents: true } },
      },
    });
    const ids = agreements.flatMap((a) => a.items.map((i) => i.productId)).filter((x): x is string => !!x);
    const stock = ids.length
      ? await prisma.storeInventory.groupBy({ by: ["productId"], where: { productId: { in: ids } }, _sum: { quantity: true } })
      : [];
    const onHand = new Map(stock.map((s) => [s.productId, s._sum.quantity ?? 0]));
    const out = agreements.map((a) => {
      const days = Math.floor((Date.now() - a.agreementDate.getTime()) / 86_400_000);
      const pct = suggestedReductionPct(days);
      // Pieces still in stock that need a price cut, or a decision from the consignor.
      const actionCount = a.items.filter((i) => {
        if (!i.productId || (onHand.get(i.productId) ?? 0) <= 0) return false;
        const due = pct > 0 && (i.product?.priceCents ?? i.priceCents) > Math.round((i.priceCents * (100 - pct)) / 100);
        return due || needsConsignorDecision(days);
      }).length;
      return {
        ...a,
        items: a.items.map((i) => ({ quantity: i.quantity, priceCents: i.priceCents })),
        payouts: undefined,
        paidCents: a.payouts.reduce((n, p) => n + p.amountCents, 0),
        actionCount,
      };
    });
    return ok({ agreements: out });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const f = createSchema.parse(await req.json());
    const storeId = user.storeId ?? f.storeId;
    if (!storeId) throw new HttpError(400, "Pick the store these items are being received at");
    const consignor = await prisma.consignor.findUnique({ where: { id: f.consignorId } });
    if (!consignor) throw new HttpError(404, "Consignor not found");

    const agreement = await prisma.$transaction(
      async (tx) => {
        const last = await tx.consignmentAgreement.findFirst({ orderBy: { number: "desc" }, select: { number: true } });
        const number = (last?.number ?? 0) + 1;
        const category = await tx.category.upsert({
          where: { name: CONSIGNMENT_CATEGORY },
          update: {},
          create: { name: CONSIGNMENT_CATEGORY, favorite: true },
        });
        const created = await tx.consignmentAgreement.create({
          data: {
            number,
            consignorId: f.consignorId,
            commissionBps: f.commissionBps,
            agreementDate: f.agreementDate ? new Date(f.agreementDate) : new Date(),
            notes: f.notes,
            storeId,
            createdById: user.id,
          },
        });
        for (let i = 0; i < f.items.length; i++) {
          const it = f.items[i];
          const product = await tx.product.create({
            data: {
              name: it.description,
              description: it.description,
              sku: `CON-${number}-${i + 1}`,
              modelNumber: it.modelNumber,
              priceCents: it.priceCents,
              // Cost = what we owe the consignor if it sells at the asking price.
              costCents: consignorShareCents(it.priceCents, f.commissionBps),
              vendor: CONSIGNMENT_VENDOR,
              categoryId: category.id,
              trackStock: true,
            },
          });
          await tx.storeInventory.create({ data: { productId: product.id, storeId, quantity: it.quantity } });
          await tx.consignmentItem.create({
            data: {
              agreementId: created.id,
              modelNumber: it.modelNumber,
              description: it.description,
              quantity: it.quantity,
              priceCents: it.priceCents,
              productId: product.id,
            },
          });
        }
        return created;
      },
      { timeout: 30000 },
    );
    return ok({ agreement }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}
