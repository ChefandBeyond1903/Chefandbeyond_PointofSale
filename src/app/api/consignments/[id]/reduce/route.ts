import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { suggestedReductionPct } from "@/lib/consignment";

type Params = { params: Promise<{ id: string }> };

// Apply the scheduled price reduction to one piece (sets the register price).
export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    const { itemId } = z.object({ itemId: z.string() }).parse(await req.json());
    const item = await prisma.consignmentItem.findFirst({
      where: { id: itemId, agreementId: id },
      include: { agreement: { select: { agreementDate: true } } },
    });
    if (!item?.productId) throw new HttpError(404, "Item not found");
    const days = Math.floor((Date.now() - item.agreement.agreementDate.getTime()) / 86_400_000);
    const pct = suggestedReductionPct(days);
    if (pct <= 0) throw new HttpError(400, "No reduction is due yet");
    const priceCents = Math.round((item.priceCents * (100 - pct)) / 100);
    await prisma.product.update({ where: { id: item.productId }, data: { priceCents } });
    return ok({ priceCents, pct });
  } catch (err) {
    return toErrorResponse(err);
  }
}
