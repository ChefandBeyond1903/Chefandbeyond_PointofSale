import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireScopedRole, scopeStoreId } from "@/lib/scope";
import { parseDateInput } from "@/lib/date";
import { ok, toErrorResponse } from "@/lib/api";
import { rebateSelect } from "@/lib/rebates";

const rebateCreateSchema = z.object({
  vendor: z.string().trim().min(1, "Choose or type the vendor").max(120),
  amountCents: z.number().int().min(1, "Enter the rebate amount"),
  receivedDate: z.string().trim().optional(),
  memo: z.string().trim().max(300).default(""),
  // Admin only: which store it belongs to (omit for company-wide).
  storeId: z.string().min(1).optional(),
});

// Vendor rebates received — income that shows on the P&L.
export async function GET(req: NextRequest) {
  try {
    const actor = await requireScopedRole("MANAGER", "ADMIN");
    const { searchParams } = new URL(req.url);
    const storeParam = searchParams.get("storeId")?.trim();
    const from = searchParams.get("from");
    const to = searchParams.get("to");

    const where: Prisma.VendorRebateWhereInput = {};
    const scoped = scopeStoreId(actor);
    if (scoped) where.storeId = scoped;
    else if (storeParam) where.storeId = storeParam;
    if (from || to) {
      where.receivedDate = {};
      if (from) where.receivedDate.gte = new Date(from);
      if (to) where.receivedDate.lte = new Date(to);
    }
    const rebates = await prisma.vendorRebate.findMany({
      where,
      orderBy: [{ receivedDate: "desc" }, { createdAt: "desc" }],
      take: 500,
      select: rebateSelect,
    });
    return ok({ rebates });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Records a rebate the vendor paid us.
export async function POST(req: NextRequest) {
  try {
    const actor = await requireScopedRole("MANAGER", "ADMIN");
    const f = rebateCreateSchema.parse(await req.json());
    // A manager's rebates belong to their own store; an admin may name one
    // (or leave it company-wide).
    const storeId = actor.role === "ADMIN" ? (f.storeId ?? null) : (actor.storeId ?? null);
    const rebate = await prisma.vendorRebate.create({
      data: {
        vendor: f.vendor,
        amountCents: f.amountCents,
        receivedDate: f.receivedDate ? parseDateInput(f.receivedDate) : new Date(),
        memo: f.memo,
        storeId,
        createdById: actor.id,
      },
      select: rebateSelect,
    });
    return ok({ rebate }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}
