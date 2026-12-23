import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireRole } from "@/lib/auth";
import { requireScopedRole, requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { consignorShareCents, PAYOUT_DELAY_DAYS, suggestedReductionPct, needsConsignorDecision } from "@/lib/consignment";

type Params = { params: Promise<{ id: string }> };

/** The agreement, with what has sold and what we owe the consignor so far. */
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
    const a = await prisma.consignmentAgreement.findUnique({
      where: { id },
      include: {
        consignor: true,
        items: { orderBy: { id: "asc" }, include: { product: { select: { priceCents: true } } } },
        payouts: { orderBy: { paidAt: "desc" } },
        createdBy: { select: { name: true } },
      },
    });
    const scoped = scopeStoreId(actor);
    if (!a || (scoped && a.storeId !== scoped)) throw new HttpError(404, "Agreement not found");

    const productIds = a.items.map((i) => i.productId).filter((x): x is string => !!x);
    const sold = productIds.length
      ? await prisma.saleItem.findMany({
          where: { productId: { in: productIds }, sale: { status: { in: ["COMPLETED", "INVOICED"] } } },
          select: {
            productId: true,
            quantity: true,
            unitPriceCents: true,
            discountCents: true,
            sale: { select: { createdAt: true, paidAt: true, status: true } },
          },
        })
      : [];
    const stock = productIds.length
      ? await prisma.storeInventory.groupBy({
          by: ["productId"],
          where: { productId: { in: productIds } },
          _sum: { quantity: true },
        })
      : [];
    const onHand = new Map(stock.map((s) => [s.productId, s._sum.quantity ?? 0]));

    const items = a.items.map((it) => {
      const rows = sold.filter((s) => s.productId === it.productId);
      const qtySold = rows.reduce((n, r) => n + r.quantity, 0);
      // Net sale amount (after line discounts, before tax).
      const saleCents = rows.reduce((n, r) => n + r.unitPriceCents * r.quantity - r.discountCents, 0);
      const payoutCents = saleCents - Math.round((saleCents * a.commissionBps) / 10000);
      const lastSold = rows.reduce<Date | null>((d, r) => {
        const when = r.sale.paidAt ?? r.sale.createdAt;
        return !d || when > d ? when : d;
      }, null);
      const payAfter = lastSold ? new Date(lastSold.getTime() + PAYOUT_DELAY_DAYS * 86_400_000) : null;
      const daysListed = Math.floor((Date.now() - a.agreementDate.getTime()) / 86_400_000);
      const stockNow = it.productId ? (onHand.get(it.productId) ?? 0) : 0;
      const pct = stockNow > 0 ? suggestedReductionPct(daysListed) : 0;
      const suggestedPriceCents = Math.round((it.priceCents * (100 - pct)) / 100);
      const currentPriceCents = it.product?.priceCents ?? it.priceCents;
      return {
        ...it,
        product: undefined,
        currentPriceCents,
        suggestedPct: pct,
        suggestedPriceCents,
        // A reduction is due when the suggested price is below what's on the register.
        reductionDue: pct > 0 && currentPriceCents > suggestedPriceCents,
        needsDecision: stockNow > 0 && needsConsignorDecision(daysListed),
        qtySold,
        saleCents,
        payoutCents,
        payAfter,
        onHand: it.productId ? (onHand.get(it.productId) ?? 0) : 0,
        daysListed,
        shareAtAskCents: consignorShareCents(it.priceCents, a.commissionBps),
      };
    });
    const paidCents = a.payouts.reduce((n, p) => n + p.amountCents, 0);
    return ok({ agreement: { ...a, items, paidCents } });
  } catch (err) {
    return toErrorResponse(err);
  }
}

const updateSchema = z.object({
  commissionBps: z.number().int().min(0).max(10000).optional(),
  status: z.enum(["ACTIVE", "CLOSED"]).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    const f = updateSchema.parse(await req.json());
    const a = await prisma.consignmentAgreement.update({ where: { id }, data: f });
    // Keep each piece's cost (our payout obligation) in step with the commission.
    if (f.commissionBps !== undefined) {
      const items = await prisma.consignmentItem.findMany({ where: { agreementId: id, productId: { not: null } } });
      for (const it of items) {
        await prisma.product.update({
          where: { id: it.productId! },
          data: { costCents: consignorShareCents(it.priceCents, f.commissionBps) },
        });
      }
    }
    return ok({ agreement: a });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Admin only. Removes the agreement, its payment records and item rows. Each
// piece's register product is deleted too (with its stock) — unless it was ever
// sold, quoted or ordered, in which case it is archived so history stays intact.
export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireRole("ADMIN");
    const { id } = await params;
    const a = await prisma.consignmentAgreement.findUnique({ where: { id }, include: { items: true } });
    if (!a) throw new HttpError(404, "Agreement not found");
    const productIds = a.items.map((i) => i.productId).filter((x): x is string => !!x);
    let deleted = 0;
    let archived = 0;
    await prisma.consignmentAgreement.delete({ where: { id } });
    for (const pid of productIds) {
      const used =
        (await prisma.saleItem.count({ where: { productId: pid } })) +
        (await prisma.quoteItem.count({ where: { productId: pid } })) +
        (await prisma.purchaseOrderItem.count({ where: { productId: pid } })) +
        (await prisma.billItem.count({ where: { productId: pid } }));
      if (used > 0) {
        await prisma.product.update({ where: { id: pid }, data: { active: false } });
        archived++;
      } else {
        await prisma.product.delete({ where: { id: pid } });
        deleted++;
      }
    }
    return ok({ deleted, archived });
  } catch (err) {
    return toErrorResponse(err);
  }
}
