import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireScopedRole, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

// Consignment report: what sold in the period, our commission, what we owe each
// consignor (all-time balance after payments), and consigned stock still on hand.
export async function GET(req: NextRequest) {
  try {
    const user = await requireScopedRole("MANAGER", "ADMIN");
    const { searchParams } = new URL(req.url);
    const now = new Date();
    const from = searchParams.get("from") ? new Date(searchParams.get("from")!) : now;
    const to = searchParams.get("to") ? new Date(searchParams.get("to")!) : now;
    const scoped = scopeStoreId(user);
    const requested = searchParams.get("storeId")?.trim() || null;
    const storeId = user.role === "ADMIN" ? requested : scoped;

    const [agreements, stores] = await Promise.all([
      prisma.consignmentAgreement.findMany({
        where: storeId ? { storeId } : {},
        include: {
          consignor: { select: { id: true, name: true } },
          items: true,
          payouts: { select: { amountCents: true } },
        },
      }),
      user.role === "ADMIN"
        ? prisma.store.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })
        : Promise.resolve([] as { id: string; name: string }[]),
    ]);

    const productIds = agreements.flatMap((a) => a.items.map((i) => i.productId)).filter((x): x is string => !!x);
    const [saleItems, stock] = productIds.length
      ? await Promise.all([
          prisma.saleItem.findMany({
            where: { productId: { in: productIds }, sale: { status: { in: ["COMPLETED", "INVOICED"] } } },
            select: {
              productId: true,
              quantity: true,
              unitPriceCents: true,
              discountCents: true,
              sale: { select: { createdAt: true, paidAt: true } },
            },
          }),
          prisma.storeInventory.groupBy({
            by: ["productId"],
            where: { productId: { in: productIds }, ...(storeId ? { storeId } : {}) },
            _sum: { quantity: true },
          }),
        ])
      : [[], []];
    const onHand = new Map(stock.map((s) => [s.productId, s._sum.quantity ?? 0]));
    const itemsByProduct = new Map<string, typeof saleItems>();
    for (const s of saleItems) {
      const l = itemsByProduct.get(s.productId) ?? [];
      l.push(s);
      itemsByProduct.set(s.productId, l);
    }

    type Row = {
      consignorId: string;
      consignor: string;
      agreements: number;
      qtySold: number;
      salesCents: number;
      commissionCents: number;
      consignorShareCents: number;
      earnedAllTimeCents: number;
      paidAllTimeCents: number;
      onHandUnits: number;
      onHandAskingCents: number;
    };
    const byConsignor = new Map<string, Row>();
    const onHandItems: {
      agreementNumber: number;
      consignor: string;
      modelNumber: string;
      description: string;
      quantity: number;
      askingCents: number;
      daysListed: number;
    }[] = [];

    for (const a of agreements) {
      const row =
        byConsignor.get(a.consignorId) ??
        {
          consignorId: a.consignorId,
          consignor: a.consignor.name,
          agreements: 0,
          qtySold: 0,
          salesCents: 0,
          commissionCents: 0,
          consignorShareCents: 0,
          earnedAllTimeCents: 0,
          paidAllTimeCents: 0,
          onHandUnits: 0,
          onHandAskingCents: 0,
        };
      row.agreements += 1;
      row.paidAllTimeCents += a.payouts.reduce((n, p) => n + p.amountCents, 0);
      for (const it of a.items) {
        for (const si of itemsByProduct.get(it.productId ?? "") ?? []) {
          const line = si.unitPriceCents * si.quantity - si.discountCents;
          const commission = Math.round((line * a.commissionBps) / 10000);
          row.earnedAllTimeCents += line - commission;
          const when = si.sale.paidAt ?? si.sale.createdAt;
          if (when >= from && when <= to) {
            row.qtySold += si.quantity;
            row.salesCents += line;
            row.commissionCents += commission;
            row.consignorShareCents += line - commission;
          }
        }
        const qty = Math.max(0, it.productId ? (onHand.get(it.productId) ?? 0) : 0);
        if (qty > 0) {
          row.onHandUnits += qty;
          row.onHandAskingCents += qty * it.priceCents;
          onHandItems.push({
            agreementNumber: a.number,
            consignor: a.consignor.name,
            modelNumber: it.modelNumber,
            description: it.description,
            quantity: qty,
            askingCents: it.priceCents,
            daysListed: Math.floor((Date.now() - a.agreementDate.getTime()) / 86_400_000),
          });
        }
      }
      byConsignor.set(a.consignorId, row);
    }

    const rows = [...byConsignor.values()]
      .map((r) => ({ ...r, balanceOwedCents: r.earnedAllTimeCents - r.paidAllTimeCents }))
      .sort((a, b) => a.consignor.localeCompare(b.consignor));
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    return ok({
      totals: {
        qtySold: sum((r) => r.qtySold),
        salesCents: sum((r) => r.salesCents),
        commissionCents: sum((r) => r.commissionCents),
        consignorShareCents: sum((r) => r.consignorShareCents),
        balanceOwedCents: sum((r) => r.balanceOwedCents),
        onHandUnits: sum((r) => r.onHandUnits),
        onHandAskingCents: sum((r) => r.onHandAskingCents),
      },
      rows,
      onHandItems: onHandItems.sort((a, b) => b.daysListed - a.daysListed),
      stores,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
