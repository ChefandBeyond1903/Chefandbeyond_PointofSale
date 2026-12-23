import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  amountCents: z.number().int().min(1, "Enter an amount"),
  method: z.string().trim().max(60).default(""),
  note: z.string().trim().max(500).default(""),
  paidAt: z.string().optional(),
});

// Record a payment made to the consignor.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    const f = schema.parse(await req.json());
    const payout = await prisma.consignmentPayout.create({
      data: {
        agreementId: id,
        amountCents: f.amountCents,
        method: f.method,
        note: f.note,
        paidAt: f.paidAt ? new Date(f.paidAt) : new Date(),
      },
    });
    return ok({ payout }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Remove a payment recorded by mistake: /payouts?payoutId=...
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    const payoutId = new URL(req.url).searchParams.get("payoutId");
    if (!payoutId) throw new HttpError(400, "payoutId required");
    await prisma.consignmentPayout.deleteMany({ where: { id: payoutId, agreementId: id } });
    return ok({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
