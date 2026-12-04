import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { createSale } from "@/lib/createSale";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireScopedUser();
    const { searchParams } = new URL(req.url);
    const take = Math.min(Number(searchParams.get("take") ?? 50), 500);
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    const cashierId = searchParams.get("cashierId")?.trim();
    const number = Number(searchParams.get("number"));
    const q = searchParams.get("q")?.trim();
    const status = searchParams.get("status")?.trim().toUpperCase();

    const where: Prisma.SaleWhereInput = {};
    // Non-admins only ever see their own store's sales; an admin may narrow to
    // one store with ?storeId=.
    const scopedStore = scopeStoreId(actor);
    const storeParam = searchParams.get("storeId")?.trim();
    if (scopedStore) where.storeId = scopedStore;
    else if (storeParam) where.storeId = storeParam;
    if (cashierId) where.cashierId = cashierId;
    if (Number.isInteger(number) && number > 0) where.number = number;
    if (status && ["COMPLETED", "INVOICED", "REFUNDED", "VOIDED"].includes(status)) {
      where.status = status;
    }
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }
    if (q) {
      // Free-text invoice search: match a number, any customer snapshot, or
      // a serial number on one of the sale's items — customers sometimes
      // only have the serial off the unit, not their name or invoice #.
      const asNumber = Number(q.replace(/[^0-9]/g, ""));
      const or: Prisma.SaleWhereInput[] = [
        { customerNameSnapshot: { contains: q, mode: "insensitive" } },
        { customerCompanySnapshot: { contains: q, mode: "insensitive" } },
        { customerEmailSnapshot: { contains: q, mode: "insensitive" } },
        { customerPhoneSnapshot: { contains: q, mode: "insensitive" } },
        { websiteOrderNumber: { contains: q, mode: "insensitive" } },
        { items: { some: { serialNumber: { contains: q, mode: "insensitive" } } } },
      ];
      if (Number.isInteger(asNumber) && asNumber > 0) or.push({ number: asNumber });
      where.OR = or;
    }

    const sales = await prisma.sale.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      include: {
        cashier: { select: { id: true, name: true } },
        salesperson: { select: { id: true, name: true } },
        customer: { select: { id: true, name: true } },
        items: true,
      },
    });
    return ok({ sales });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser();
    return await createSale(user, await req.json());
  } catch (err) {
    return toErrorResponse(err);
  }
}
