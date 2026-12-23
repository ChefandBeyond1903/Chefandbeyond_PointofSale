import { prisma } from "@/lib/prisma";
import { requireScopedUser } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

// Every stock-tracked product with its reorder point and total on-hand across
// all stores — the Reorder page groups these by vendor.
export async function GET() {
  try {
    const actor = await requireScopedUser();
    const [products, inv, onOrderItems] = await Promise.all([
      prisma.product.findMany({
        where: { active: true, trackStock: true, vendor: { not: "Consignment" } },
        orderBy: { name: "asc" },
        take: 5000,
        select: {
          id: true, name: true, sku: true, vendor: true, costCents: true,
          reorderPoint: true, reorderQty: true,
        },
      }),
      prisma.storeInventory.groupBy({ by: ["productId"], _sum: { quantity: true } }),
      // Units already on an open purchase order (ordered, not yet received).
      prisma.purchaseOrderItem.findMany({
        where: { productId: { not: null }, po: { status: { in: ["OPEN", "SENT"] } } },
        select: { productId: true, quantity: true, receivedQuantity: true },
      }),
    ]);
    const onOrder = new Map<string, number>();
    for (const i of onOrderItems) {
      const left = Math.max(0, i.quantity - i.receivedQuantity);
      if (left > 0) onOrder.set(i.productId!, (onOrder.get(i.productId!) ?? 0) + left);
    }
    const onHand = new Map(inv.map((i) => [i.productId, i._sum.quantity ?? 0]));
    const rows = products.map((p) => ({ ...p, onHand: onHand.get(p.id) ?? 0, onOrder: onOrder.get(p.id) ?? 0 }));
    return ok({ rows, canEdit: actor.role === "ADMIN" || actor.role === "MANAGER" });
  } catch (err) {
    return toErrorResponse(err);
  }
}
