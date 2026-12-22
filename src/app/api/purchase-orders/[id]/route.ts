import { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, requireScopedRole, scopeStoreId } from "@/lib/scope";
import { purchaseOrderPatchSchema } from "@/lib/validation";
import { parseDateInput } from "@/lib/date";
import { computeSubtotalCents, itemAmountCents, assertPoNumberAvailable, withCbPrefix } from "@/lib/purchaseOrder";
import { moveReceivedStock } from "@/lib/moveBillStock";
import { ok, toErrorResponse } from "@/lib/api";

type Params = { params: Promise<{ id: string }> };

/** 404 unless the caller's store scope covers this PO. */
async function loadScoped(id: string, actor: Awaited<ReturnType<typeof requireScopedUser>>) {
  const scoped = scopeStoreId(actor);
  const po = await prisma.purchaseOrder.findUnique({ where: { id }, select: { storeId: true } });
  if (!po || (scoped && po.storeId !== scoped)) {
    throw new HttpError(404, "Purchase order not found");
  }
}

export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedUser();
    const { id } = await params;
    await loadScoped(id, actor);
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        items: { orderBy: { sortOrder: "asc" } },
        categoryLines: { orderBy: { sortOrder: "asc" } },
        createdBy: { select: { id: true, name: true } },
        sale: { select: { id: true, number: true, createdAt: true } },
        bills: {
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            billNumber: true,
            status: true,
            subtotalCents: true,
            paidAt: true,
            paymentMethod: true,
          },
        },
        expenses: {
          orderBy: { createdAt: "asc" },
          select: { id: true, category: true, amountCents: true, memo: true, status: true },
        },
      },
    });
    if (!po) throw new HttpError(404, "Purchase order not found");
    return ok({ purchaseOrder: po });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const { id } = await params;
    await loadScoped(id, actor);
    const f = purchaseOrderPatchSchema.parse(await req.json());
    if (f.poNumber !== undefined && f.poNumber.trim()) {
      f.poNumber = withCbPrefix(f.poNumber);
      await assertPoNumberAvailable(f.poNumber, id);
    }

    const data: Prisma.PurchaseOrderUpdateInput = {};
    const scalars = [
      "vendor", "status", "poNumber", "note", "email", "ccBcc",
      "mailingAddress", "shipTo", "shippingAddress", "shipVia", "storeName",
      "permitNumber", "messageToCustomer", "poRef", "salesRep", "mobileNumber",
      "messageToVendor", "memo", "terms",
    ] as const;
    for (const k of scalars) {
      if (f[k] !== undefined) (data as Record<string, unknown>)[k] = f[k];
    }
    if (f.tags !== undefined) data.tags = JSON.stringify(f.tags);
    if (f.shippingCents !== undefined) data.shippingCents = f.shippingCents;
    if (f.dropShipFeeCents !== undefined) data.dropShipFeeCents = f.dropShipFeeCents;
    if (f.taxCents !== undefined) data.taxCents = f.taxCents;
    if (f.taxState !== undefined) data.taxState = f.taxState;
    if (f.minOrderFeeCents !== undefined) data.minOrderFeeCents = f.minOrderFeeCents;
    if (f.processingFeeBps !== undefined) data.processingFeeBps = f.processingFeeBps;
    if (f.processingFeeCents !== undefined) data.processingFeeCents = f.processingFeeCents;
    if (f.earlyPayDiscountBps !== undefined) data.earlyPayDiscountBps = f.earlyPayDiscountBps;
    if (f.vendorCreditCents !== undefined) data.vendorCreditCents = f.vendorCreditCents;
    if (f.poDate !== undefined) data.poDate = f.poDate ? parseDateInput(f.poDate) : new Date();
    if (f.dueDate !== undefined) data.dueDate = f.dueDate ? parseDateInput(f.dueDate) : null;

    const replacingLines = f.categoryLines !== undefined || f.itemLines !== undefined;
    // The subtotal folds in shipping/drop-ship/tax, so changing any of those
    // also recomputes it.
    const recompute =
      replacingLines ||
      f.shippingCents !== undefined ||
      f.dropShipFeeCents !== undefined ||
      f.taxCents !== undefined ||
      f.minOrderFeeCents !== undefined ||
      f.processingFeeCents !== undefined ||
      f.earlyPayDiscountBps !== undefined ||
      f.vendorCreditCents !== undefined;

    const po = await prisma.$transaction(async (tx) => {
      if (recompute) {
        const current = await tx.purchaseOrder.findUnique({
          where: { id },
          include: { categoryLines: true, items: true, expenses: { select: { amountCents: true } } },
        });
        if (!current) throw new HttpError(404, "Purchase order not found");

        const catLines = f.categoryLines ?? current.categoryLines.map((l) => ({
          category: l.category, description: l.description, amountCents: l.amountCents,
          customerProject: l.customerProject, klass: l.klass,
        }));
        const itemLines = f.itemLines ?? current.items.map((l) => ({
          productId: l.productId, productService: l.nameSnapshot, sku: l.skuSnapshot,
          description: l.description, quantity: l.quantity, rateCents: l.unitCostCents,
          customerProject: l.customerProject, klass: l.klass,
        }));

        if (f.categoryLines !== undefined) {
          await tx.purchaseOrderCategoryLine.deleteMany({ where: { poId: id } });
          await tx.purchaseOrderCategoryLine.createMany({
            data: f.categoryLines.map((l, i) => ({
              poId: id,
              category: l.category, description: l.description, amountCents: l.amountCents,
              customerProject: l.customerProject, klass: l.klass, sortOrder: i,
            })),
          });
        }
        if (f.itemLines !== undefined) {
          await tx.purchaseOrderItem.deleteMany({ where: { poId: id } });
          await tx.purchaseOrderItem.createMany({
            data: f.itemLines.map((l, i) => ({
              poId: id,
              productId: l.productId ?? null,
              nameSnapshot: l.productService, skuSnapshot: l.sku, description: l.description,
              quantity: l.quantity, unitCostCents: l.rateCents, lineCostCents: itemAmountCents(l),
              customerProject: l.customerProject, klass: l.klass, sortOrder: i,
            })),
          });
        }
        const shippingCents = f.shippingCents ?? current.shippingCents;
        const dropShipFeeCents = f.dropShipFeeCents ?? current.dropShipFeeCents;
        const taxCents = f.taxCents ?? current.taxCents;
        // Plus any operating expenses logged against this PO's "other cost" form.
        const expensesCents = current.expenses.reduce((s, e) => s + e.amountCents, 0);
        data.subtotalCents =
          computeSubtotalCents(catLines, itemLines, shippingCents, dropShipFeeCents, taxCents, {
            minOrderFeeCents: f.minOrderFeeCents ?? current.minOrderFeeCents,
            processingFeeCents: f.processingFeeCents ?? current.processingFeeCents,
            earlyPayDiscountBps: f.earlyPayDiscountBps ?? current.earlyPayDiscountBps,
            vendorCreditCents: f.vendorCreditCents ?? current.vendorCreditCents,
          }) +
          expensesCents;
      }

      // Ship-to changed to another of our stores: stock already received
      // against this PO moves from the old store to the new one.
      if (f.shipTo !== undefined && f.shipTo.trim()) {
        const shipToStore = await tx.store.findFirst({
          where: { name: { equals: f.shipTo.trim(), mode: "insensitive" } },
          select: { id: true },
        });
        if (shipToStore) await moveReceivedStock(tx, id, shipToStore.id);
      }

      return tx.purchaseOrder.update({
        where: { id },
        data,
        include: {
          items: { orderBy: { sortOrder: "asc" } },
          categoryLines: { orderBy: { sortOrder: "asc" } },
          createdBy: { select: { id: true, name: true } },
          sale: { select: { id: true, number: true } },
        },
      });
    });

    return ok({ purchaseOrder: po });
  } catch (err) {
    return toErrorResponse(err);
  }
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const { id } = await params;
    await loadScoped(id, actor);
    await prisma.purchaseOrder.delete({ where: { id } });
    return ok({ ok: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
