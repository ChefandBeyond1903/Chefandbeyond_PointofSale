import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireScopedRole, requireScopedUser } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { consignorSchema } from "@/lib/consignorSchema";

export async function GET() {
  try {
    await requireScopedUser();
    const consignors = await prisma.consignor.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { agreements: true } } },
    });
    return ok({ consignors });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const data = consignorSchema.parse(await req.json());
    const consignor = await prisma.consignor.create({ data });
    return ok({ consignor }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}
