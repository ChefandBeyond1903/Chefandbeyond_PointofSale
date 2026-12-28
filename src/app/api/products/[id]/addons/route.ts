import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole, requireScopedUser } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

type Params = { params: Promise<{ id: string }> };

const select = {
  id: true,
  priceCents: true,
  addon: { select: { id: true, name: true, sku: true, modelNumber: true, priceCents: true, umrpCents: true } },
} as const;

// The add-ons offered with one product (for the product edit form).
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    await requireScopedUser();
    const { id } = await params;
    const addons = await prisma.productAddon.findMany({ where: { productId: id }, select, orderBy: { createdAt: "asc" } });
    return ok({ addons });
  } catch (err) {
    return toErrorResponse(err);
  }
}

const bodySchema = z.object({ addonId: z.string().min(1), priceCents: z.number().int().min(0) });

// Add an add-on, or change its special price if already there.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    const f = bodySchema.parse(await req.json());
    if (f.addonId === id) throw new HttpError(400, "A product can't be its own add-on");
    const addon = await prisma.product.findUnique({ where: { id: f.addonId }, select: { umrpCents: true, name: true } });
    if (!addon) throw new HttpError(404, "Add-on product not found");
    if (actor.role !== "ADMIN" && addon.umrpCents > 0 && f.priceCents < addon.umrpCents) {
      throw new HttpError(400, `"${addon.name}" can't be priced below its minimum price.`);
    }
    await prisma.productAddon.upsert({
      where: { productId_addonId: { productId: id, addonId: f.addonId } },
      update: { priceCents: f.priceCents },
      create: { productId: id, addonId: f.addonId, priceCents: f.priceCents },
    });
    const addons = await prisma.productAddon.findMany({ where: { productId: id }, select, orderBy: { createdAt: "asc" } });
    return ok({ addons });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Remove an add-on: ?addonId=
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    const { id } = await params;
    const addonId = new URL(req.url).searchParams.get("addonId");
    if (!addonId) throw new HttpError(400, "addonId required");
    await prisma.productAddon.deleteMany({ where: { productId: id, addonId } });
    const addons = await prisma.productAddon.findMany({ where: { productId: id }, select, orderBy: { createdAt: "asc" } });
    return ok({ addons });
  } catch (err) {
    return toErrorResponse(err);
  }
}
