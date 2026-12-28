import { prisma } from "@/lib/prisma";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

// Every "sell this with that" pairing, with the add-on as a register-ready product.
// The register / invoice form load this once, then offer the add-ons locally.
export async function GET() {
  try {
    const actor = await requireScopedUser();
    const rows = await prisma.productAddon.findMany({
      where: { addon: { active: true } },
      orderBy: { createdAt: "asc" },
      select: {
        productId: true,
        priceCents: true,
        addon: {
          select: {
            id: true,
            name: true,
            sku: true,
            barcode: true,
            modelNumber: true,
            priceCents: true,
            costCents: true,
            umrpCents: true,
            trackStock: true,
            active: true,
            favorite: true,
            vendor: true,
            excludeFromRebate: true,
            buyingGroup: true,
            categoryId: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
    });
    const scoped = scopeStoreId(actor);
    const ids = [...new Set(rows.map((r) => r.addon.id))];
    const stock = ids.length
      ? await prisma.storeInventory.groupBy({
          by: ["productId"],
          where: { productId: { in: ids }, ...(scoped ? { storeId: scoped } : {}) },
          _sum: { quantity: true },
        })
      : [];
    const onHand = new Map(stock.map((s) => [s.productId, s._sum.quantity ?? 0]));
    return ok({
      addons: rows.map((r) => ({
        productId: r.productId,
        priceCents: r.priceCents,
        product: { ...r.addon, stock: onHand.get(r.addon.id) ?? 0 },
      })),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}
