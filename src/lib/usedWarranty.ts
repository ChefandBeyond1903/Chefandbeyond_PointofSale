// The optional 30-day warranty offered when selling used / consigned equipment:
// priced at a percentage of the item's selling price, rung as a line for the
// "30 Day Warranty for Used Equipment" product.
export const USED_WARRANTY_SKU = "UW30";
export const USED_WARRANTY_BPS = 600; // 6%
export const USED_WARRANTY_CATEGORIES = ["Used", "Consignment"] as const;

export function isUsedWarrantyCategory(name: string | null | undefined): boolean {
  return !!name && (USED_WARRANTY_CATEGORIES as readonly string[]).includes(name);
}

/** Warranty price for an item selling at `priceCents`. */
export function usedWarrantyCents(priceCents: number): number {
  return Math.round((priceCents * USED_WARRANTY_BPS) / 10_000);
}
