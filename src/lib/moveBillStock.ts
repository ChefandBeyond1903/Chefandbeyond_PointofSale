import type { Prisma } from "@prisma/client";

/**
 * Re-home the stock a PO's received bills put into inventory. When a PO's
 * "Ship to" store changes, anything already received against it was counted
 * at the old store — take it back out there (down to zero for a single
 * receipt) and add it to the new store, and point each bill at the new store.
 * Bills that didn't receive items (bill-only) only get their store updated.
 */
export async function moveReceivedStock(tx: Prisma.TransactionClient, poId: string, newStoreId: string) {
  const bills = await tx.bill.findMany({
    where: { poId, NOT: { storeId: newStoreId } },
    select: {
      id: true,
      storeId: true,
      receivedItems: true,
      inventoryApplied: true,
      items: { select: { productId: true, quantity: true } },
    },
  });
  let movedUnits = 0;
  for (const b of bills) {
    if (b.receivedItems && b.inventoryApplied && b.storeId) {
      for (const it of b.items) {
        if (!it.productId || !it.quantity) continue;
        await tx.storeInventory.upsert({
          where: { productId_storeId: { productId: it.productId, storeId: b.storeId } },
          create: { productId: it.productId, storeId: b.storeId, quantity: -it.quantity },
          update: { quantity: { decrement: it.quantity } },
        });
        await tx.storeInventory.upsert({
          where: { productId_storeId: { productId: it.productId, storeId: newStoreId } },
          create: { productId: it.productId, storeId: newStoreId, quantity: it.quantity },
          update: { quantity: { increment: it.quantity } },
        });
        movedUnits += it.quantity;
      }
    }
    await tx.bill.update({ where: { id: b.id }, data: { storeId: newStoreId } });
  }
  return { bills: bills.length, movedUnits };
}
