import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { consignorSchema } from "@/lib/consignorSchema";

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  try {
    await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const { id } = await params;
    const data = consignorSchema.parse(await req.json());
    const consignor = await prisma.consignor.update({ where: { id }, data });
    return ok({ consignor });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    const n = await prisma.consignmentAgreement.count({ where: { consignorId: id } });
    if (n > 0) throw new HttpError(409, "This consignor has agreements and can't be deleted.");
    await prisma.consignor.delete({ where: { id } });
    return ok({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
