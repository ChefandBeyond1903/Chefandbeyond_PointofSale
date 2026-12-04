import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole, scopeStoreId } from "@/lib/scope";
import { parseDateInput } from "@/lib/date";
import { ok, toErrorResponse } from "@/lib/api";
import { rebateSelect } from "@/lib/rebates";

type Params = { params: Promise<{ id: string }> };

const rebatePatchSchema = z.object({
  vendor: z.string().trim().min(1).max(120).optional(),
  amountCents: z.number().int().min(1).optional(),
  receivedDate: z.string().trim().optional(),
  memo: z.string().trim().max(300).optional(),
});

/** 404 unless the caller's store scope covers this rebate. */
async function loadScoped(id: string, actor: Awaited<ReturnType<typeof requireScopedRole>>) {
  const scoped = scopeStoreId(actor);
  const row = await prisma.vendorRebate.findUnique({ where: { id }, select: { storeId: true } });
  if (!row || (scoped && row.storeId !== scoped)) throw new HttpError(404, "Rebate not found");
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    await loadScoped(id, actor);
    const f = rebatePatchSchema.parse(await req.json());
    const rebate = await prisma.vendorRebate.update({
      where: { id },
      data: {
        ...(f.vendor !== undefined ? { vendor: f.vendor } : {}),
        ...(f.amountCents !== undefined ? { amountCents: f.amountCents } : {}),
        ...(f.receivedDate ? { receivedDate: parseDateInput(f.receivedDate) } : {}),
        ...(f.memo !== undefined ? { memo: f.memo } : {}),
      },
      select: rebateSelect,
    });
    return ok({ rebate });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    await loadScoped(id, actor);
    await prisma.vendorRebate.delete({ where: { id } });
    return ok({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
