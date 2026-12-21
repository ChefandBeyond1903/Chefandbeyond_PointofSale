import { prisma } from "@/lib/prisma";
import { requireScopedUser } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

// Every stock-tracked product with its reorder point and total on-hand across
// all stores — the Reorder page groups these by vendor.
export async function GET() {
  try {
    const actor = await requireScopedUser();
    const [products, inv] = await Promise.all([
      prisma.product.findMany({
        where: { active: true, trackStock: true },
        orderBy: { name: "asc" },
        take: 5000,
        select: {
          id: true, name: true, sku: true, vendor: true, costCents: true,
          reorderPoint: true, reorderQty: true,
        },
      }),
      prisma.storeInventory.groupBy({ by: ["productId"], _sum: { quantity: true } }),
    ]);
    const onHand = new Map(inv.map((i) => [i.productId, i._sum.quantity ?? 0]));
    const rows = products.map((p) => ({ ...p, onHand: onHand.get(p.id) ?? 0 }));
    return ok({ rows, canEdit: actor.role === "ADMIN" || actor.role === "MANAGER" });
  } catch (err) {
    return toErrorResponse(err);
  }
}
