import { prisma } from "@/lib/prisma";
import { requireScopedUser } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { USED_WARRANTY_SKU } from "@/lib/usedWarranty";

// The warranty product, as a register-ready product, for the "30-day warranty?"
// prompt on used / consignment equipment. null when it hasn't been set up.
export async function GET() {
  try {
    await requireScopedUser();
    const product = await prisma.product.findFirst({
      where: { sku: USED_WARRANTY_SKU, active: true },
      select: {
        id: true, name: true, sku: true, barcode: true, modelNumber: true, priceCents: true,
        costCents: true, umrpCents: true, trackStock: true, active: true, favorite: true,
        vendor: true, excludeFromRebate: true, buyingGroup: true, categoryId: true,
        category: { select: { id: true, name: true } },
      },
    });
    return ok({ product: product ? { ...product, stock: 0 } : null });
  } catch (err) {
    return toErrorResponse(err);
  }
}
