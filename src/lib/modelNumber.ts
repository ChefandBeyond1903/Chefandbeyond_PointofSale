/**
 * Model number from a SKU: drop the 3-letter vendor prefix and its dash —
 * "ATO-CSTEA-4C" → "CSTEA-4C". A SKU without that prefix is its own model number.
 */
export function modelFromSku(sku: string | null | undefined): string {
  const s = (sku ?? "").trim();
  const m = /^[A-Za-z]{3}-(.+)$/.exec(s);
  return m ? m[1] : s;
}
