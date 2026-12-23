import { modelFromSku } from "@/lib/modelNumber";
import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireRole, HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import {
  productBulkDeleteSchema,
  productBulkUpdateSchema,
  productCreateSchema,
} from "@/lib/validation";
import { ok, toErrorResponse } from "@/lib/api";
import { searchTerms } from "@/lib/search";
import { ensureVendor } from "@/lib/vendors";

export async function GET(req: NextRequest) {
  try {
    const actor = await requireScopedUser();
    const { searchParams } = new URL(req.url);
    const q = searchParams.get("q")?.trim();
    const categoryId = searchParams.get("categoryId")?.trim();
    const includeInactive = searchParams.get("all") === "1";
    const favoritesOnly = searchParams.get("favorite") === "1";
    // The register grid never shows description/timestamps; skipping them keeps
    // a full-catalog load small. The Products admin page asks for detail=1.
    const withDetail = searchParams.get("detail") === "1";
    const take = Math.min(Number(searchParams.get("take") ?? 200), 5000);
    const storeIdParam = searchParams.get("storeId")?.trim();

    const where: Prisma.ProductWhereInput = {};
    if (!includeInactive) where.active = true;
    if (favoritesOnly) where.favorite = true;
    if (categoryId) where.categoryId = categoryId;
    if (q) {
      // Order- and format-independent: every term must appear somewhere in the
      // name, description, SKU, or barcode (case-insensitive), in any order.
      const terms = searchTerms(q);
      if (terms.length) {
        where.AND = terms.map((term) => ({
          OR: [
            { name: { contains: term, mode: "insensitive" } },
            { description: { contains: term, mode: "insensitive" } },
            { sku: { contains: term, mode: "insensitive" } },
            { modelNumber: { contains: term, mode: "insensitive" } },
            { barcode: { contains: term, mode: "insensitive" } },
          ],
        }));
      }
    }

    // Skip description + timestamps unless detail=1: a description can be ~1KB
    // and there can be thousands of products, so the register load stays lean.
    const rows = await prisma.product.findMany({
      where,
      orderBy: { name: "asc" },
      take,
      select: {
        id: true,
        name: true,
        sku: true,
        barcode: true,
        priceCents: true,
        costCents: true,
        umrpCents: true,
        trackStock: true,
        active: true,
        favorite: true,
        vendor: true,
        excludeFromRebate: true,
        buyingGroup: true,
        modelNumber: true,
        reorderPoint: true,
        reorderQty: true,
        categoryId: true,
        category: { select: { id: true, name: true } },
        description: withDetail,
        createdAt: withDetail,
        updatedAt: withDetail,
      },
    });

    // On-hand per store in one grouped query. Non-admins are pinned to their
    // own store; an admin has no assigned store and instead picks one on the
    // register (?storeId=), falling back to every store combined when none
    // is picked.
    const scopedStore = scopeStoreId(actor);
    const stockStoreId = scopedStore ?? storeIdParam ?? null;
    const byProductStore = new Map<string, Map<string, number>>();
    // Every physical store's on-hand, purely informational — shown on the
    // register alongside the item, not selectable. The Website store isn't a
    // physical location, so it's left out of this breakdown. Both lookups are
    // independent, so they run together instead of back to back.
    const [grouped, displayStores] = await Promise.all([
      rows.length
        ? prisma.storeInventory.groupBy({
            by: ["productId", "storeId"],
            _sum: { quantity: true },
            where: { productId: { in: rows.map((r) => r.id) } },
          })
        : Promise.resolve([]),
      rows.some((r) => r.trackStock)
        ? prisma.store.findMany({
            where: { active: true, name: { not: "Chef and Beyond - Website" } },
            orderBy: { name: "asc" },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    for (const g of grouped) {
      const m = byProductStore.get(g.productId) ?? new Map<string, number>();
      m.set(g.storeId, g._sum.quantity ?? 0);
      byProductStore.set(g.productId, m);
    }

    const products = rows.map((p) => {
      const storeMap = byProductStore.get(p.id);
      const stock = stockStoreId
        ? (storeMap?.get(stockStoreId) ?? 0)
        : [...(storeMap?.values() ?? [])].reduce((a, b) => a + b, 0);
      const storeStock =
        p.trackStock && displayStores.length > 0
          ? displayStores.map((s) => ({
              storeId: s.id,
              storeName: s.name,
              quantity: storeMap?.get(s.id) ?? 0,
            }))
          : [];
      return { ...p, stock, ...(storeStock.length ? { storeStock } : {}) };
    });
    return ok({ products });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    // Cashiers can add a product too — the register lets them create one on the
    // spot when a search finds nothing. The Products page still gates its create
    // UI to MANAGER+ (see products/page.tsx `canManage`).
    const actor = await requireRole("CASHIER", "MANAGER", "ADMIN");
    const data = productCreateSchema.parse(await req.json());
    // Only an admin may set a resale floor.
    if (actor.role !== "ADMIN") data.umrpCents = 0;
    if (data.umrpCents > 0 && data.priceCents < data.umrpCents) {
      throw new HttpError(400, "Price can't be below the minimum resale price (UMRP)");
    }
    const product = await prisma.product.create({
      data: {
        name: data.name,
        sku: data.sku,
        barcode: data.barcode,
        description: data.description,
        modelNumber: data.modelNumber || modelFromSku(data.sku),
        priceCents: data.priceCents,
        costCents: data.costCents,
        umrpCents: data.umrpCents,
        trackStock: data.trackStock,
        active: data.active,
        favorite: data.favorite,
        vendor: data.vendor,
        categoryId: data.categoryId,
        excludeFromRebate: data.excludeFromRebate,
        buyingGroup: data.buyingGroup,
        reorderPoint: data.reorderPoint,
        reorderQty: data.reorderQty,
      },
      include: { category: { select: { id: true, name: true } } },
    });
    await ensureVendor(product.vendor);
    // Favoriting a product for the register also favorites its category.
    if (product.favorite && product.categoryId) {
      await prisma.category.update({
        where: { id: product.categoryId },
        data: { favorite: true },
      });
    }
    return ok({ product }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Bulk edit from the Products page: move/clear category (and/or set active) on
// many products at once. Per-product PATCH lives at /api/products/[id].
export async function PATCH(req: NextRequest) {
  try {
    await requireRole("MANAGER", "ADMIN");
    const { ids, categoryId, active, buyingGroup } = productBulkUpdateSchema.parse(await req.json());

    const data: Prisma.ProductUncheckedUpdateManyInput = {};
    if (categoryId !== undefined) {
      if (categoryId !== null) {
        const cat = await prisma.category.findUnique({
          where: { id: categoryId },
          select: { id: true },
        });
        if (!cat) throw new HttpError(400, "Category not found");
      }
      data.categoryId = categoryId;
    }
    if (active !== undefined) data.active = active;
    if (buyingGroup !== undefined) data.buyingGroup = buyingGroup;

    const { count } = await prisma.product.updateMany({
      where: { id: { in: ids } },
      data,
    });
    return ok({ count });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Bulk delete. Default (hard:false) archives — active:false, keeping sale
// history, same as the single-product DELETE. hard:true permanently removes
// every selected product that no sale line references; any that ARE referenced
// are archived instead so invoices stay intact. Returns how many of each.
export async function DELETE(req: NextRequest) {
  try {
    await requireRole("MANAGER", "ADMIN");
    const { ids, hard } = productBulkDeleteSchema.parse(await req.json());

    if (!hard) {
      const { count } = await prisma.product.updateMany({
        where: { id: { in: ids } },
        data: { active: false },
      });
      return ok({ archived: count, deleted: 0 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const referenced = new Set(
        (
          await tx.saleItem.findMany({
            where: { productId: { in: ids } },
            select: { productId: true },
            distinct: ["productId"],
          })
        ).map((r) => r.productId),
      );
      const removable = ids.filter((id) => !referenced.has(id));

      if (removable.length) {
        // Detach optional references, then let StoreInventory cascade on delete.
        await tx.purchaseOrderItem.updateMany({
          where: { productId: { in: removable } },
          data: { productId: null },
        });
        await tx.billItem.updateMany({
          where: { productId: { in: removable } },
          data: { productId: null },
        });
        await tx.product.deleteMany({ where: { id: { in: removable } } });
      }
      if (referenced.size) {
        await tx.product.updateMany({
          where: { id: { in: [...referenced] } },
          data: { active: false },
        });
      }
      return { deleted: removable.length, archived: referenced.size };
    });

    return ok(result);
  } catch (err) {
    return toErrorResponse(err);
  }
}
